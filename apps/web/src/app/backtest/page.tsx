'use client';

import React, { useEffect, useState } from 'react';
import type { BacktestApiResponse, BacktestSummaryData } from '@/lib/types';

function usd(n: number): string {
  return `${n < 0 ? '-' : ''}$${Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

function PnlChart({ series }: { series: BacktestSummaryData['series'] }) {
  const W = 800;
  const H = 320;
  const pad = { l: 64, r: 16, t: 16, b: 28 };
  const values = series.flatMap((p) => [p.fixedCumulativeNetPnlUsd, p.darwinCumulativeNetPnlUsd]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const n = Math.max(series.length - 1, 1);
  const x = (i: number) => pad.l + (i / n) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - min) / span) * (H - pad.t - pad.b);
  const line = (pick: (p: BacktestSummaryData['series'][number]) => number) =>
    series.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(pick(p)).toFixed(1)}`).join(' ');
  const ticks = [min, min + span / 2, max];

  return (
    <svg data-testid="pnl-chart" viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Cumulative LP P&L comparison">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#1e293b" />
          <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#64748b">
            {usd(t)}
          </text>
        </g>
      ))}
      <text x={pad.l} y={H - 8} fontSize="11" fill="#64748b">step 1</text>
      <text x={W - pad.r} y={H - 8} textAnchor="end" fontSize="11" fill="#64748b">step {series[series.length - 1]?.step}</text>
      <path d={line((p) => p.fixedCumulativeNetPnlUsd)} fill="none" stroke="#f59e0b" strokeWidth="2" />
      <path d={line((p) => p.darwinCumulativeNetPnlUsd)} fill="none" stroke="#34d399" strokeWidth="2" />
    </svg>
  );
}

export default function BacktestPage() {
  const [res, setRes] = useState<BacktestApiResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/backtest', { cache: 'no-store' })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        setRes((await r.json()) as BacktestApiResponse);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const d = res?.available ? res.data : undefined;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-mono text-xl font-bold text-white">LVR Backtest</h1>
        <p className="text-sm text-slate-400">Fixed fee LP vs DarwinFeeHook dynamic fees (SPEC §8.6).</p>
      </div>

      {error && <p data-testid="backtest-error" className="text-sm text-amber-300">Failed to load backtest: {error}</p>}
      {!error && !res && <p className="text-sm text-slate-400">Loading…</p>}
      {res && !d && (
        <div data-testid="backtest-empty" className="rounded-lg border border-slate-800 bg-[#0a1019] p-6">
          <p className="font-mono text-sm font-bold text-white">Run backtest to generate live replay results</p>
          <p className="mt-1 text-sm text-slate-400">{res.message}</p>
          <p className="mt-1 font-mono text-xs text-slate-500">{res.filePath}</p>
        </div>
      )}
      {d && (
        <>
          <section className="rounded-lg border border-slate-800 bg-[#0a1019] p-4">
            <div className="mb-2 flex flex-wrap gap-4 text-xs">
              <span className="text-amber-400">━ Fixed {d.fixedFee.feeBps / 100}% fee ({d.fixedFee.feeBps} bps)</span>
              <span className="text-emerald-400">━ DarwinFeeHook dynamic fee</span>
              <span className="text-slate-500">Generated {d.generatedAt}{d.datasetName ? ` · ${d.datasetName}` : ''}</span>
            </div>
            {d.series.length > 1 ? (
              <PnlChart series={d.series} />
            ) : (
              <p className="text-sm text-slate-400">Result file has no time series to plot.</p>
            )}
          </section>
          <section className="overflow-x-auto rounded-lg border border-slate-800 bg-[#0a1019] p-4">
            <table data-testid="backtest-metrics" className="w-full text-left font-mono text-xs">
              <thead className="text-slate-500">
                <tr><th className="py-1">Metric</th><th>Fixed fee</th><th>DarwinFeeHook</th></tr>
              </thead>
              <tbody>
                <tr className="border-t border-slate-800"><td className="py-1">Total swaps</td><td colSpan={2}>{d.totalSwaps}</td></tr>
                <tr className="border-t border-slate-800"><td className="py-1">Fee revenue</td><td>{usd(d.fixedFee.totalFeeRevenueUsd)}</td><td>{usd(d.darwinHook.totalFeeRevenueUsd)}</td></tr>
                <tr className="border-t border-slate-800"><td className="py-1">LVR loss</td><td>{usd(d.fixedFee.totalLvrLossUsd)}</td><td>{usd(d.darwinHook.totalLvrLossUsd)}</td></tr>
                <tr className="border-t border-slate-800"><td className="py-1">Net LP P&amp;L</td><td>{usd(d.fixedFee.netLpPnlUsd)}</td><td>{usd(d.darwinHook.netLpPnlUsd)}</td></tr>
                <tr className="border-t border-slate-800"><td className="py-1">LVR reduction</td><td colSpan={2} data-testid="lvr-reduction">{Math.round(d.lvrReductionPct * 100)} bps ({d.lvrReductionPct.toFixed(2)}%)</td></tr>
                <tr className="border-t border-slate-800"><td className="py-1">Net LP advantage</td><td colSpan={2}>{usd(d.netLpImprovementUsd)}</td></tr>
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  );
}
