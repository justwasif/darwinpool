import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildSummary,
  dynamicFeePips,
  generateSyntheticDataset,
  markoutLossUsd,
  renderSvg,
  renderTable,
  simulate,
  writeReport,
} from '../src/index.js';

describe('backtest', () => {
  it('computes markout LVR', () => {
    const swap = { block: 1, timestamp: 1, side: 'buy' as const, notionalUsd: 1000, price: 3000 };
    expect(markoutLossUsd(swap, 3030)).toBeCloseTo(10);
    expect(markoutLossUsd({ ...swap, side: 'sell' }, 3030)).toBeCloseTo(-10);
  });

  it('clamps dynamic fee to [500, 10000] pips', () => {
    expect(dynamicFeePips({ volatility1hBps: 0, imbalance: 0 })).toBe(500);
    expect(dynamicFeePips({ volatility1hBps: 1e9, imbalance: 1 })).toBe(10_000);
    const ds = generateSyntheticDataset(7, 400);
    for (const p of simulate(ds.swaps).series) {
      expect(p.darwinFeeBps).toBeGreaterThanOrEqual(5);
      expect(p.darwinFeeBps).toBeLessThanOrEqual(100);
    }
  });

  it('is deterministic and net = fees - LVR for the fixed strategy', () => {
    const ds = generateSyntheticDataset(1, 300);
    const a = simulate(ds.swaps);
    expect(simulate(ds.swaps)).toEqual(a);
    expect(a.fixed.netUsd).toBeCloseTo(a.fixed.feeRevenueUsd - a.fixed.lvrUsd);
    expect(a.series).toHaveLength(300);
  });

  it('writes summary.json, svg and table compatible with the web schema', async () => {
    const ds = generateSyntheticDataset(3, 300);
    const s = buildSummary(ds.meta, simulate(ds.swaps));
    const dir = await mkdtemp(join(tmpdir(), 'bt-'));
    const out = await writeReport(dir, s);
    const json = JSON.parse(await readFile(out.summary, 'utf8')) as Record<string, any>;
    for (const k of ['generatedAt', 'totalSwaps', 'toxicOrderFlowPct', 'lvrReductionPct', 'netLpImprovementUsd']) {
      expect(json).toHaveProperty(k);
    }
    for (const k of ['feeBps', 'totalFeeRevenueUsd', 'totalLvrLossUsd', 'netLpPnlUsd']) {
      expect(typeof json.fixedFee[k]).toBe('number');
    }
    for (const k of ['avgFeeBps', 'totalFeeRevenueUsd', 'totalLvrLossUsd', 'netLpPnlUsd']) {
      expect(typeof json.darwinHook[k]).toBe('number');
    }
    for (const k of ['step', 'midPrice', 'fixedFeeBps', 'darwinFeeBps', 'fixedCumulativeLvrUsd', 'darwinCumulativeLvrUsd', 'fixedCumulativeNetPnlUsd', 'darwinCumulativeNetPnlUsd']) {
      expect(typeof json.series[0][k]).toBe('number');
    }
    expect(renderSvg(s)).toMatch(/^<svg[\s\S]*<\/svg>\s*$/);
    expect(await readFile(out.table, 'utf8')).toBe(renderTable(s));
    expect(renderTable(s)).toContain('| Net LP P&L |');
  });
});
