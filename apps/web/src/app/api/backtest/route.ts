import { promises as fs } from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';
import type { BacktestApiResponse, BacktestSummaryData } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<NextResponse<BacktestApiResponse>> {
  const candidates = [
    process.env.BACKTEST_SUMMARY_PATH,
    path.resolve(process.cwd(), 'public/backtest-summary.json'),
    path.resolve(process.cwd(), '../../backtest/results/summary.json'),
    path.resolve(process.cwd(), 'backtest/results/summary.json'),
  ].filter((p): p is string => Boolean(p));

  for (const filePath of candidates) {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const data = normalizeBacktestJson(parsed);
      return NextResponse.json({
        available: true,
        filePath,
        data,
      });
    } catch {
      // Check next candidate path
    }
  }

  const defaultPath =
    candidates[0] ?? path.resolve(process.cwd(), '../../backtest/results/summary.json');

  return NextResponse.json({
    available: false,
    filePath: defaultPath,
    message:
      'Backtest summary file (backtest/results/summary.json) has not been generated yet. Run the backtest runner to populate live LVR replay metrics.',
  });
}

function normalizeBacktestJson(raw: Record<string, unknown>): BacktestSummaryData {
  const fixedRaw = (raw.fixedFee ?? raw.fixed ?? raw.baseline ?? {}) as Record<string, unknown>;
  const darwinRaw = (raw.darwinHook ?? raw.darwin ?? raw.dynamic ?? {}) as Record<string, unknown>;
  const seriesRaw = Array.isArray(raw.series)
    ? raw.series
    : Array.isArray(raw.steps)
      ? raw.steps
      : Array.isArray(raw.timeline)
        ? raw.timeline
        : [];

  const fixedLvr = Number(fixedRaw.totalLvrLossUsd ?? fixedRaw.lvrLossUsd ?? fixedRaw.lvr ?? 0);
  const darwinLvr = Number(darwinRaw.totalLvrLossUsd ?? darwinRaw.lvrLossUsd ?? darwinRaw.lvr ?? 0);
  const fixedNet = Number(fixedRaw.netLpPnlUsd ?? fixedRaw.netPnlUsd ?? fixedRaw.netPnl ?? 0);
  const darwinNet = Number(darwinRaw.netLpPnlUsd ?? darwinRaw.netPnlUsd ?? darwinRaw.netPnl ?? 0);

  const computedLvrReduction =
    typeof raw.lvrReductionPct === 'number'
      ? raw.lvrReductionPct
      : fixedLvr > 0
        ? ((fixedLvr - darwinLvr) / fixedLvr) * 100
        : 0;

  return {
    generatedAt: String(raw.generatedAt ?? raw.timestamp ?? new Date().toISOString()),
    datasetName: typeof raw.datasetName === 'string' ? raw.datasetName : undefined,
    totalSwaps: Number(raw.totalSwaps ?? raw.swapCount ?? seriesRaw.length),
    toxicOrderFlowPct:
      typeof raw.toxicOrderFlowPct === 'number' ? raw.toxicOrderFlowPct : undefined,
    fixedFee: {
      feeBps: Number(fixedRaw.feeBps ?? 5),
      totalFeeRevenueUsd: Number(fixedRaw.totalFeeRevenueUsd ?? fixedRaw.feeRevenueUsd ?? 0),
      totalLvrLossUsd: fixedLvr,
      netLpPnlUsd: fixedNet,
      ...(typeof fixedRaw.sharpeRatio === 'number' ? { sharpeRatio: fixedRaw.sharpeRatio } : {}),
      ...(typeof fixedRaw.maxDrawdownUsd === 'number'
        ? { maxDrawdownUsd: fixedRaw.maxDrawdownUsd }
        : {}),
    },
    darwinHook: {
      avgFeeBps: Number(darwinRaw.avgFeeBps ?? darwinRaw.feeBps ?? 0),
      ...(typeof darwinRaw.minFeeBps === 'number' ? { minFeeBps: darwinRaw.minFeeBps } : {}),
      ...(typeof darwinRaw.maxFeeBps === 'number' ? { maxFeeBps: darwinRaw.maxFeeBps } : {}),
      totalFeeRevenueUsd: Number(darwinRaw.totalFeeRevenueUsd ?? darwinRaw.feeRevenueUsd ?? 0),
      totalLvrLossUsd: darwinLvr,
      ...(typeof darwinRaw.totalAgentRebatesUsd === 'number'
        ? { totalAgentRebatesUsd: darwinRaw.totalAgentRebatesUsd }
        : {}),
      netLpPnlUsd: darwinNet,
      ...(typeof darwinRaw.sharpeRatio === 'number' ? { sharpeRatio: darwinRaw.sharpeRatio } : {}),
      ...(typeof darwinRaw.maxDrawdownUsd === 'number'
        ? { maxDrawdownUsd: darwinRaw.maxDrawdownUsd }
        : {}),
    },
    lvrReductionPct: computedLvrReduction,
    netLpImprovementUsd:
      typeof raw.netLpImprovementUsd === 'number'
        ? raw.netLpImprovementUsd
        : darwinNet - fixedNet,
    series: seriesRaw.map((pt, idx) => {
      const p = pt as Record<string, unknown>;
      return {
        step: Number(p.step ?? idx + 1),
        timestamp: typeof p.timestamp === 'string' || typeof p.timestamp === 'number' ? p.timestamp : undefined,
        midPrice: Number(p.midPrice ?? p.price ?? 0),
        volatilityBps: typeof p.volatilityBps === 'number' ? p.volatilityBps : undefined,
        fixedFeeBps: Number(p.fixedFeeBps ?? 5),
        darwinFeeBps: Number(p.darwinFeeBps ?? p.dynamicFeeBps ?? 0),
        fixedCumulativeLvrUsd: Number(p.fixedCumulativeLvrUsd ?? p.fixedLvrUsd ?? 0),
        darwinCumulativeLvrUsd: Number(p.darwinCumulativeLvrUsd ?? p.darwinLvrUsd ?? 0),
        fixedCumulativeNetPnlUsd: Number(p.fixedCumulativeNetPnlUsd ?? p.fixedNetPnlUsd ?? 0),
        darwinCumulativeNetPnlUsd: Number(p.darwinCumulativeNetPnlUsd ?? p.darwinNetPnlUsd ?? 0),
      };
    }),
  };
}
