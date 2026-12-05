'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { buildEtherscanTxUrl, buildHashscanTxUrl, getIndexerBaseUrl } from '@/lib/api';
import type { EvolutionEventRecord, EvolutionResponse } from '@/lib/types';

interface CloseReport {
  epochId?: number;
  prunedAgents?: string[];
  spawnedAgents?: Array<{ ensName: string; parentEnsName?: string; generation?: number }>;
  txHashes?: string[];
  hcsSequenceNumber?: number;
  [key: string]: unknown;
}

interface CloseResponse {
  ok: boolean;
  endpoint?: string;
  error?: string;
  result?: CloseReport;
}

function DiffList({ diff }: { diff?: EvolutionEventRecord['genomeDiff'] }) {
  if (!diff || Object.keys(diff).length === 0) return null;
  return (
    <ul className="mt-1 font-mono text-[11px] text-slate-400">
      {Object.entries(diff).map(([k, v]) => (
        <li key={k}>
          {k}: {String(v.from)} → <span className="text-emerald-300">{String(v.to)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function EvolutionPage() {
  const [data, setData] = useState<EvolutionResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [adminKey, setAdminKey] = useState('');
  const [closing, setClosing] = useState(false);
  const [closeRes, setCloseRes] = useState<CloseResponse | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${getIndexerBaseUrl()}/v1/evolution`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`Indexer returned HTTP ${res.status}`);
      const raw = (await res.json()) as Partial<EvolutionResponse>;
      setData({ epochs: raw.epochs ?? [], events: raw.events ?? [], auctions: raw.auctions ?? [] });
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const closeEpoch = async () => {
    setClosing(true);
    setCloseRes(null);
    try {
      const res = await fetch('/api/evolution/close', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adminApiKey: adminKey }),
      });
      const body = (await res.json()) as CloseResponse;
      setCloseRes(body);
      if (body.ok) void load();
    } catch (e) {
      setCloseRes({ ok: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      setClosing(false);
    }
  };

  const report = closeRes?.result;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-mono text-xl font-bold text-white">Evolution &amp; CCA</h1>
        <p className="text-sm text-slate-400">Epoch history, prunes, births and child-token auctions (SPEC §8.5).</p>
      </div>

      <section className="rounded-lg border border-slate-800 bg-[#0a1019] p-4">
        <h2 className="mb-2 font-mono text-sm font-bold text-white">Close Epoch (admin)</h2>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-slate-400">
            Admin secret
            <input
              data-testid="admin-key"
              type="password"
              autoComplete="off"
              value={adminKey}
              onChange={(e) => setAdminKey(e.target.value)}
              className="mt-1 block w-64 rounded border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100"
            />
          </label>
          <button
            data-testid="close-epoch"
            disabled={closing}
            onClick={() => void closeEpoch()}
            className="rounded border border-red-500/50 bg-red-950/40 px-3 py-1.5 text-xs font-semibold text-red-200 hover:bg-red-900/50 disabled:opacity-50"
          >
            {closing ? 'Closing…' : 'Close Epoch'}
          </button>
        </div>
        {closeRes && !closeRes.ok && (
          <p data-testid="close-error" className="mt-3 text-sm text-amber-300">{closeRes.error}</p>
        )}
        {closeRes?.ok && (
          <div data-testid="close-report" className="mt-3 rounded border border-emerald-500/40 bg-emerald-950/20 p-3 text-sm">
            <div className="font-mono font-bold text-emerald-300">
              EpochCloseReport{report?.epochId !== undefined ? ` #${report.epochId}` : ''}
            </div>
            <div className="mt-2 text-xs text-slate-300">
              Pruned: {(report?.prunedAgents ?? []).join(', ') || 'none'}
            </div>
            <div className="text-xs text-slate-300">
              Spawned:{' '}
              {(report?.spawnedAgents ?? []).map((s) => `${s.ensName}${s.parentEnsName ? ` (from ${s.parentEnsName})` : ''}`).join(', ') || 'none'}
            </div>
            <div className="mt-1 flex flex-wrap gap-2 font-mono text-xs">
              {(report?.txHashes ?? []).map((h) => (
                <a key={h} href={buildEtherscanTxUrl(h)} target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline">
                  {h.slice(0, 10)}…
                </a>
              ))}
            </div>
            <details className="mt-2 text-xs text-slate-400">
              <summary className="cursor-pointer">Full report JSON</summary>
              <pre className="overflow-x-auto">{JSON.stringify(report, null, 2)}</pre>
            </details>
          </div>
        )}
      </section>

      {error ? (
        <p data-testid="evolution-error" className="rounded border border-amber-500/40 bg-amber-950/40 p-3 text-sm text-amber-300">
          Indexer unavailable: {error}
        </p>
      ) : loading || !data ? (
        <p className="text-sm text-slate-400">Loading evolution data…</p>
      ) : (
        <>
          <section>
            <h2 className="mb-2 font-mono text-sm font-bold text-white">CCA auctions</h2>
            {data.auctions.length === 0 ? (
              <p className="text-sm text-slate-400">No child-generation auctions yet.</p>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {data.auctions.map((a) => (
                  <div key={a.auctionId} data-testid="cca-card" className="rounded-lg border border-slate-800 bg-[#0a1019] p-4 font-mono text-xs">
                    <div className="text-sm font-bold text-white">{a.agentEnsName}</div>
                    <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                      <span className="text-slate-500">shareToken</span>
                      <span className="break-all">{a.tokenSymbol ?? ''} {a.tokenAddress ?? '—'}</span>
                      <span className="text-slate-500">auction</span>
                      <span className="break-all">{a.ccaContractAddress}</span>
                      <span className="text-slate-500">clearingPrice</span>
                      <span>{String(a.clearingPrice)}</span>
                      <span className="text-slate-500">currencyRaised</span>
                      <span>{String(a.currencyRaised)}</span>
                      <span className="text-slate-500">isGraduated</span>
                      <span>{String(a.graduated)}</span>
                      <span className="text-slate-500">finalized</span>
                      <span>{String(a.finalized)}</span>
                      <span className="text-slate-500">v4 poolId</span>
                      <span className="break-all">{a.v4PoolId ?? 'not yet created'}</span>
                    </div>
                    {a.txHash && (
                      <a href={a.etherscanUrl ?? buildEtherscanTxUrl(a.txHash)} target="_blank" rel="noreferrer" className="mt-2 inline-block text-emerald-400 hover:underline">
                        Etherscan
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <h2 className="mb-2 font-mono text-sm font-bold text-white">Epoch history</h2>
            {data.epochs.length === 0 ? (
              <p className="text-sm text-slate-400">No epochs closed yet.</p>
            ) : (
              <ol className="space-y-4 border-l border-slate-700 pl-4">
                {[...data.epochs].sort((x, y) => y.epochId - x.epochId).map((ep) => {
                  const evs = data.events.filter((e) => e.epochId === ep.epochId);
                  return (
                    <li key={ep.epochId} data-testid="epoch-item" className="rounded-lg border border-slate-800 bg-[#0a1019] p-4">
                      <div className="font-mono text-sm font-bold text-white">
                        Epoch {ep.epochId}{' '}
                        <span className="text-xs font-normal text-slate-500">{new Date(ep.closedAt).toLocaleString()}</span>
                      </div>
                      <div className="text-xs text-slate-400">
                        {ep.survivorCount}/{ep.totalAgents} survivors
                      </div>
                      {evs.length > 0 && (
                        <ul className="mt-2 space-y-2 text-xs">
                          {evs.map((ev, i) => (
                            <li key={ev.id ?? `${ev.type}-${i}`}>
                              <span className={`font-mono font-semibold ${ev.type === 'prune' ? 'text-red-400' : 'text-emerald-300'}`}>
                                {ev.type}
                              </span>{' '}
                              <span className="font-mono">{ev.agentEnsName}</span>
                              {ev.parentEnsName && <span className="text-slate-500"> ← {ev.parentEnsName}</span>}
                              {ev.details && <span className="text-slate-400"> — {ev.details}</span>}
                              <DiffList diff={ev.genomeDiff} />
                              <span className="ml-2 inline-flex gap-2">
                                {ev.txHash && (
                                  <a href={ev.etherscanUrl ?? buildEtherscanTxUrl(ev.txHash)} target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline">
                                    Etherscan
                                  </a>
                                )}
                                {(ev.hashscanUrl || ep.hcsSequenceNumber !== undefined) && ev.hashscanUrl && (
                                  <a href={ev.hashscanUrl} target="_blank" rel="noreferrer" className="text-sky-400 hover:underline">
                                    HashScan
                                  </a>
                                )}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {evs.length === 0 && (
                        <div className="mt-2 text-xs text-slate-400">
                          Pruned: {ep.prunedAgents.join(', ') || 'none'} · Spawned:{' '}
                          {ep.spawnedAgents.map((s) => s.ensName).join(', ') || 'none'}
                        </div>
                      )}
                      <div className="mt-2 flex flex-wrap gap-2 font-mono text-[11px]">
                        {(ep.txHashes ?? []).map((h) => (
                          <a key={h} href={buildEtherscanTxUrl(h)} target="_blank" rel="noreferrer" className="text-emerald-400 hover:underline">
                            {h.slice(0, 10)}…
                          </a>
                        ))}
                        {ep.txHashes?.[0] && (
                          <a href={buildHashscanTxUrl(ep.txHashes[0])} target="_blank" rel="noreferrer" className="text-sky-400 hover:underline">
                            HashScan
                          </a>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>
        </>
      )}
    </div>
  );
}
