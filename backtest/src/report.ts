import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatasetMeta } from './fetcher.js';
import type { SimResult } from './simulator.js';

export interface BacktestSummary {
  generatedAt: string;
  datasetName: string;
  dataset: DatasetMeta;
  totalSwaps: number;
  toxicOrderFlowPct: number;
  fixedFee: {
    feeBps: number;
    totalFeeRevenueUsd: number;
    totalLvrLossUsd: number;
    netLpPnlUsd: number;
    maxDrawdownUsd: number;
  };
  darwinHook: {
    avgFeeBps: number;
    minFeeBps: number;
    maxFeeBps: number;
    totalFeeRevenueUsd: number;
    totalLvrLossUsd: number;
    totalAgentRebatesUsd: number;
    netLpPnlUsd: number;
    maxDrawdownUsd: number;
  };
  lvrReductionPct: number;
  lvrReductionBps: number;
  feeCaptureDeltaUsd: number;
  netLpImprovementUsd: number;
  series: SimResult['series'];
}

export function buildSummary(meta: DatasetMeta, r: SimResult, now = new Date()): BacktestSummary {
  return {
    generatedAt: now.toISOString(),
    datasetName: meta.name,
    dataset: meta,
    totalSwaps: r.totalSwaps,
    toxicOrderFlowPct: r.toxicOrderFlowPct,
    fixedFee: {
      feeBps: r.fixed.feeBps,
      totalFeeRevenueUsd: r.fixed.feeRevenueUsd,
      totalLvrLossUsd: r.fixed.lvrUsd,
      netLpPnlUsd: r.fixed.netUsd,
      maxDrawdownUsd: r.fixed.maxDrawdownUsd,
    },
    darwinHook: {
      avgFeeBps: r.darwin.avgFeeBps,
      minFeeBps: r.darwin.minFeeBps,
      maxFeeBps: r.darwin.maxFeeBps,
      totalFeeRevenueUsd: r.darwin.feeRevenueUsd,
      totalLvrLossUsd: r.darwin.lvrUsd,
      totalAgentRebatesUsd: r.darwin.rebatesUsd,
      netLpPnlUsd: r.darwin.netUsd,
      maxDrawdownUsd: r.darwin.maxDrawdownUsd,
    },
    lvrReductionPct: r.lvrReductionPct,
    lvrReductionBps: r.lvrReductionBps,
    feeCaptureDeltaUsd: r.feeCaptureDeltaUsd,
    netLpImprovementUsd: r.netLpImprovementUsd,
    series: r.series,
  };
}

const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;

export function renderTable(s: BacktestSummary): string {
  return [
    `Dataset: \`${s.dataset.name}\` — pool \`${s.dataset.pool}\`, blocks ${s.dataset.startBlock}–${s.dataset.endBlock}, source: ${s.dataset.source}. ${s.totalSwaps} swaps.`,
    '',
    '| Metric | Fixed 0.05% | DarwinFeeHook |',
    '| --- | ---: | ---: |',
    `| Avg fee (bps) | ${s.fixedFee.feeBps.toFixed(2)} | ${s.darwinHook.avgFeeBps.toFixed(2)} |`,
    `| LP fee revenue | ${usd(s.fixedFee.totalFeeRevenueUsd)} | ${usd(s.darwinHook.totalFeeRevenueUsd)} |`,
    `| Agent rebates | — | ${usd(s.darwinHook.totalAgentRebatesUsd)} |`,
    `| LVR (markout loss) | ${usd(s.fixedFee.totalLvrLossUsd)} | ${usd(s.darwinHook.totalLvrLossUsd)} |`,
    `| Net LP P&L | ${usd(s.fixedFee.netLpPnlUsd)} | ${usd(s.darwinHook.netLpPnlUsd)} |`,
    `| Max drawdown | ${usd(s.fixedFee.maxDrawdownUsd)} | ${usd(s.darwinHook.maxDrawdownUsd)} |`,
    '',
    `LVR reduction: **${s.lvrReductionPct.toFixed(2)}%** (${s.lvrReductionBps.toFixed(0)} bps). Fee capture delta: ${usd(s.feeCaptureDeltaUsd)}. Net LP improvement: ${usd(s.netLpImprovementUsd)}.`,
    '',
  ].join('\n');
}

export function renderSvg(s: BacktestSummary): string {
  const W = 800;
  const H = 420;
  const m = { l: 70, r: 20, t: 50, b: 40 };
  const pts = s.series;
  const vals = pts.flatMap((p) => [p.fixedCumulativeNetPnlUsd, p.darwinCumulativeNetPnlUsd, 0]);
  const min = Math.min(...vals, 0);
  const max = Math.max(...vals, 1);
  const x = (i: number) => m.l + (pts.length > 1 ? (i / (pts.length - 1)) * (W - m.l - m.r) : 0);
  const y = (v: number) => m.t + (1 - (v - min) / (max - min || 1)) * (H - m.t - m.b);
  const path = (k: 'fixedCumulativeNetPnlUsd' | 'darwinCumulativeNetPnlUsd') =>
    pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join(' ');
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui,sans-serif">
<rect width="${W}" height="${H}" fill="#fff"/>
<text x="${m.l}" y="26" font-size="16" font-weight="600" fill="#111">Cumulative LP net P&amp;L (fees − LVR): fixed 0.05% vs DarwinFeeHook</text>
<text x="${m.l}" y="42" font-size="11" fill="#666">${esc(s.dataset.name)} · ${s.totalSwaps} swaps · LVR reduction ${s.lvrReductionPct.toFixed(1)}%</text>
<line x1="${m.l}" y1="${y(0).toFixed(1)}" x2="${W - m.r}" y2="${y(0).toFixed(1)}" stroke="#bbb" stroke-dasharray="4 3"/>
<line x1="${m.l}" y1="${m.t}" x2="${m.l}" y2="${H - m.b}" stroke="#333"/>
<text x="${m.l - 6}" y="${m.t + 4}" font-size="11" text-anchor="end" fill="#333">${esc(usd(max))}</text>
<text x="${m.l - 6}" y="${H - m.b}" font-size="11" text-anchor="end" fill="#333">${esc(usd(min))}</text>
<text x="${W / 2}" y="${H - 10}" font-size="11" text-anchor="middle" fill="#333">swap #</text>
<path d="${path('fixedCumulativeNetPnlUsd')}" fill="none" stroke="#d9534f" stroke-width="1.8"/>
<path d="${path('darwinCumulativeNetPnlUsd')}" fill="none" stroke="#2a7de1" stroke-width="1.8"/>
<rect x="${W - 210}" y="56" width="10" height="10" fill="#d9534f"/><text x="${W - 195}" y="65" font-size="12">Fixed 0.05%</text>
<rect x="${W - 210}" y="74" width="10" height="10" fill="#2a7de1"/><text x="${W - 195}" y="83" font-size="12">DarwinFeeHook</text>
</svg>
`;
}

export async function writeReport(dir: string, s: BacktestSummary): Promise<{ summary: string; svg: string; table: string }> {
  await mkdir(dir, { recursive: true });
  const out = { summary: join(dir, 'summary.json'), svg: join(dir, 'lvr-comparison.svg'), table: join(dir, 'table.md') };
  await Promise.all([
    writeFile(out.summary, `${JSON.stringify(s, null, 2)}\n`),
    writeFile(out.svg, renderSvg(s)),
    writeFile(out.table, renderTable(s)),
  ]);
  return out;
}
