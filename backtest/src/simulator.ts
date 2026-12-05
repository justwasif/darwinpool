import { MAX_FEE_PIPS, MIN_FEE_PIPS, clampFeePips } from '@darwinpool/shared';
import type { Swap } from './fetcher.js';

export const FIXED_FEE_PIPS = 500;
export const REBATE_FRACTION = 0.1;

export interface SimOptions {
  /** Markout horizon in seconds for LVR measurement. */
  markoutSec?: number;
  /** Rolling window in seconds for volatility and order flow imbalance. */
  windowSec?: number;
  rebateFraction?: number;
}

export interface FeeInputs {
  volatility1hBps: number;
  imbalance: number;
}

export function toxicityScore({ volatility1hBps, imbalance }: FeeInputs): number {
  const volTerm = volatility1hBps / (volatility1hBps + 100);
  return Math.min(1, Math.max(0, 0.6 * Math.abs(imbalance) + 0.4 * volTerm));
}

/** Dynamic fee in pips, clamped to [MIN_FEE_PIPS, MAX_FEE_PIPS]. */
export function dynamicFeePips(inputs: FeeInputs): number {
  const raw = MIN_FEE_PIPS + toxicityScore(inputs) * (MAX_FEE_PIPS - MIN_FEE_PIPS);
  return clampFeePips(Math.round(raw));
}

/** LP loss from one swap: trader's signed markout in USD (positive = LP lost). */
export function markoutLossUsd(swap: Swap, futurePrice: number): number {
  const move = (futurePrice - swap.price) / swap.price;
  return swap.notionalUsd * (swap.side === 'buy' ? move : -move);
}

export interface StrategyTotals {
  feeRevenueUsd: number;
  lvrUsd: number;
  rebatesUsd: number;
  netUsd: number;
}

export interface SeriesPoint {
  step: number;
  timestamp: number;
  midPrice: number;
  volatilityBps: number;
  fixedFeeBps: number;
  darwinFeeBps: number;
  fixedCumulativeLvrUsd: number;
  darwinCumulativeLvrUsd: number;
  fixedCumulativeNetPnlUsd: number;
  darwinCumulativeNetPnlUsd: number;
}

export interface SimResult {
  totalSwaps: number;
  toxicOrderFlowPct: number;
  fixed: StrategyTotals & { feeBps: number; maxDrawdownUsd: number };
  darwin: StrategyTotals & { avgFeeBps: number; minFeeBps: number; maxFeeBps: number; maxDrawdownUsd: number };
  lvrReductionBps: number;
  lvrReductionPct: number;
  feeCaptureDeltaUsd: number;
  netLpImprovementUsd: number;
  series: SeriesPoint[];
}

export function simulate(swaps: Swap[], opts: SimOptions = {}): SimResult {
  const markoutSec = opts.markoutSec ?? 300;
  const windowSec = opts.windowSec ?? 3600;
  const rebate = opts.rebateFraction ?? REBATE_FRACTION;
  const fixedFee = FIXED_FEE_PIPS / 1e6;

  const fixed: StrategyTotals = { feeRevenueUsd: 0, lvrUsd: 0, rebatesUsd: 0, netUsd: 0 };
  const darwin: StrategyTotals = { feeRevenueUsd: 0, lvrUsd: 0, rebatesUsd: 0, netUsd: 0 };
  const series: SeriesPoint[] = [];
  const window: number[] = [];
  let lo = 0;
  let fut = 0;
  let toxicCount = 0;
  let feeSum = 0;
  let minFee = Infinity;
  let maxFee = 0;
  let peakF = 0;
  let peakD = 0;
  let ddF = 0;
  let ddD = 0;
  let totalNotional = 0;
  let totalLossNotional = 0;

  for (let i = 0; i < swaps.length; i++) {
    const s = swaps[i]!;
    while (lo < i && s.timestamp - swaps[lo]!.timestamp > windowSec) lo++;
    // Fee uses only past swaps (no lookahead).
    let buyVol = 0;
    let sellVol = 0;
    let rv = 0;
    for (let j = Math.max(lo, 1); j < i; j++) {
      const prev = swaps[j - 1]!;
      const cur = swaps[j]!;
      const ret = Math.log(cur.price / prev.price);
      rv += ret * ret;
    }
    for (let j = lo; j < i; j++) {
      if (swaps[j]!.side === 'buy') buyVol += swaps[j]!.notionalUsd;
      else sellVol += swaps[j]!.notionalUsd;
    }
    const flow = buyVol + sellVol;
    const imbalance = flow > 0 ? (buyVol - sellVol) / flow : 0;
    // Imbalance counts as adverse only when it matches this swap's direction.
    const directional = s.side === 'buy' ? imbalance : -imbalance;
    const volBps = Math.sqrt(rv) * 1e4;
    window.length = 0;
    const feePips = dynamicFeePips({ volatility1hBps: volBps, imbalance: Math.max(0, directional) });

    if (fut < i) fut = i;
    while (fut < swaps.length - 1 && swaps[fut]!.timestamp < s.timestamp + markoutSec) fut++;
    const loss = markoutLossUsd(s, swaps[fut]!.price);
    if (loss > 0) toxicCount++;
    totalNotional += s.notionalUsd;
    totalLossNotional += Math.max(0, loss);

    const fFee = s.notionalUsd * fixedFee;
    const dFee = s.notionalUsd * (feePips / 1e6);
    fixed.feeRevenueUsd += fFee;
    fixed.lvrUsd += loss;
    fixed.netUsd += fFee - loss;
    darwin.feeRevenueUsd += dFee;
    darwin.rebatesUsd += dFee * rebate;
    darwin.lvrUsd += loss;
    darwin.netUsd += dFee * (1 - rebate) - loss;

    feeSum += feePips;
    minFee = Math.min(minFee, feePips);
    maxFee = Math.max(maxFee, feePips);
    peakF = Math.max(peakF, fixed.netUsd);
    peakD = Math.max(peakD, darwin.netUsd);
    ddF = Math.max(ddF, peakF - fixed.netUsd);
    ddD = Math.max(ddD, peakD - darwin.netUsd);

    series.push({
      step: i + 1,
      timestamp: s.timestamp,
      midPrice: s.price,
      volatilityBps: volBps,
      fixedFeeBps: FIXED_FEE_PIPS / 100,
      darwinFeeBps: feePips / 100,
      fixedCumulativeLvrUsd: fixed.lvrUsd,
      darwinCumulativeLvrUsd: darwin.lvrUsd,
      fixedCumulativeNetPnlUsd: fixed.netUsd,
      darwinCumulativeNetPnlUsd: darwin.netUsd,
    });
  }
  void totalNotional;
  void totalLossNotional;

  const n = swaps.length;
  // The hook cannot change realised markout for a fixed flow; its LVR benefit is net fee capture against that loss.
  const darwinNetLvrUsd = darwin.lvrUsd - (darwin.feeRevenueUsd - darwin.rebatesUsd - fixed.feeRevenueUsd);
  const lvrReductionPct = fixed.lvrUsd > 0 ? ((fixed.lvrUsd - darwinNetLvrUsd) / fixed.lvrUsd) * 100 : 0;
  return {
    totalSwaps: n,
    toxicOrderFlowPct: n ? (toxicCount / n) * 100 : 0,
    fixed: { ...fixed, feeBps: FIXED_FEE_PIPS / 100, maxDrawdownUsd: ddF },
    darwin: {
      ...darwin,
      avgFeeBps: n ? feeSum / n / 100 : 0,
      minFeeBps: n ? minFee / 100 : 0,
      maxFeeBps: maxFee / 100,
      maxDrawdownUsd: ddD,
    },
    lvrReductionBps: lvrReductionPct * 100,
    lvrReductionPct,
    feeCaptureDeltaUsd: darwin.feeRevenueUsd - fixed.feeRevenueUsd,
    netLpImprovementUsd: darwin.netUsd - fixed.netUsd,
    series,
  };
}
