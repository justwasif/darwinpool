'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { buildEtherscanTxUrl, getIndexerBaseUrl } from '@/lib/api';
import type { FleetAgent, HookEventRecord, HookSimulateResponse } from '@/lib/types';

type Scenario = 'fresh' | 'no_hook_data' | 'pruned';

const MODES: Array<{ id: Scenario; title: string; blurb: string }> = [
  { id: 'fresh', title: 'Fresh Signed Quote', blurb: "Quote signed with the agent's registered signer → QuoteApplied" },
  { id: 'no_hook_data', title: 'No HookData', blurb: 'Empty hookData → conservative default fee' },
  { id: 'pruned', title: 'Revoked / Pruned Signer', blurb: 'Same quote from a signer the fleet no longer recognises → QuoteRejected' },
];

function pips(bps: number): string {
  return `${bps} bps (${(bps * 100).toLocaleString()} pips)`;
}

export default function HookPlaygroundPage() {
  const [agents, setAgents] = useState<FleetAgent[]>([]);
  const [agentName, setAgentName] = useState('');
  const [amount, setAmount] = useState('1000000000000000000');
  const [zeroForOne, setZeroForOne] = useState(true);
  const [running, setRunning] = useState<Scenario | null>(null);
  const [result, setResult] = useState<HookSimulateResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [events, setEvents] = useState<HookEventRecord[]>([]);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [loadingEvents, setLoadingEvents] = useState(true);

  const load = useCallback(async () => {
    setLoadingEvents(true);
    try {
      const base = getIndexerBaseUrl();
      const [fleetRes, evRes] = await Promise.all([
        fetch(`${base}/v1/fleet`, { cache: 'no-store' }),
        fetch(`${base}/v1/hook-events`, { cache: 'no-store' }),
      ]);
      if (fleetRes.ok) {
        const f = (await fleetRes.json()) as { agents?: FleetAgent[] };
        setAgents(f.agents ?? []);
      }
      if (!evRes.ok) throw new Error(`Indexer returned HTTP ${evRes.status}`);
      const raw = (await evRes.json()) as
        | HookEventRecord[]
        | { events?: HookEventRecord[]; hookEvents?: HookEventRecord[] };
      setEvents(Array.isArray(raw) ? raw : (raw.events ?? raw.hookEvents ?? []));
      setEventsError(null);
    } catch (e) {
      setEventsError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingEvents(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const simulate = async (scenario: Scenario) => {
    setRunning(scenario);
    setError(null);
    try {
      const res = await fetch('/api/hook/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scenario,
          zeroForOne,
          amountSpecified: amount,
          ...(agentName ? { agentName } : {}),
        }),
      });
      const data = (await res.json()) as HookSimulateResponse;
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setResult(data);
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(null);
    }
  };

  const rejected = result?.expectedEvent === 'QuoteRejected';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-mono text-xl font-bold text-white">Hook Playground</h1>
        <p className="text-sm text-slate-400">
          Every result is the deployed DarwinFeeHook's own answer: beforeSwap is simulated on Sepolia as the Uniswap v4 PoolManager, on the real flagship pool.
        </p>
      </div>

      <section className="rounded-lg border border-slate-800 bg-[#0a1019] p-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs text-slate-400">
            Agent (optional)
            <select
              data-testid="hook-agent"
              value={agentName}
              onChange={(e) => setAgentName(e.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100"
            >
              <option value="">Auto (live)</option>
              {agents.map((a) => (
                <option key={a.ensName} value={a.ensName}>
                  {a.ensName} [{a.status}]
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-slate-400">
            Amount specified (wei)
            <input
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100"
            />
          </label>
          <label className="text-xs text-slate-400">
            Direction
            <select
              value={zeroForOne ? '1' : '0'}
              onChange={(e) => setZeroForOne(e.target.value === '1')}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-xs text-slate-100"
            >
              <option value="1">zeroForOne</option>
              <option value="0">oneForZero</option>
            </select>
          </label>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {MODES.map((m) => (
            <button
              key={m.id}
              data-testid={`mode-${m.id}`}
              disabled={running !== null}
              onClick={() => void simulate(m.id)}
              className="rounded-lg border border-slate-700 bg-slate-900/60 p-3 text-left transition hover:border-emerald-500/50 disabled:opacity-50"
            >
              <div className="text-sm font-semibold text-white">
                {running === m.id ? 'Simulating…' : m.title}
              </div>
              <div className="text-xs text-slate-400">{m.blurb}</div>
            </button>
          ))}
        </div>
      </section>

      {error && (
        <div data-testid="hook-error" className="rounded border border-amber-500/40 bg-amber-950/40 p-3 text-sm text-amber-300">
          Simulation failed: {error}
        </div>
      )}

      {result && (
        <section
          data-testid="hook-result"
          className={`rounded-lg border p-4 ${
            rejected ? 'border-red-500/60 bg-red-950/30' : 'border-emerald-500/40 bg-emerald-950/20'
          }`}
        >
          <div
            data-testid="hook-event"
            className={`font-mono text-2xl font-bold ${rejected ? 'text-red-400' : 'text-emerald-300'}`}
          >
            {result.expectedEvent === 'QuoteRejected'
              ? 'QuoteRejected (Pruned)'
              : result.expectedEvent === 'DefaultFallback'
                ? 'DefaultFallback (no hookData)'
                : 'QuoteApplied'}
          </div>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <dt className="text-xs text-slate-400">Applied fee</dt>
              <dd data-testid="hook-fee" className="font-mono">{pips(result.appliedFeeBps)}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">Default fee</dt>
              <dd className="font-mono">{pips(result.defaultFeeBps)}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">Estimated hook rebate (wei)</dt>
              <dd data-testid="hook-rebate" className="font-mono">{result.rebateAccruedWei}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">Agent</dt>
              <dd className="break-all font-mono">{result.agentName}</dd>
            </div>
          </dl>
          {result.rejectionReason && (
            <p className="mt-3 text-sm text-slate-300">{result.rejectionReason}</p>
          )}
          <details className="mt-3 text-xs text-slate-400">
            <summary className="cursor-pointer">hookData &amp; calldata</summary>
            <p className="mt-2 break-all font-mono">hookData: {result.hookData}</p>
            <p className="mt-2 break-all font-mono">calldata: {result.calldata}</p>
            <p className="mt-2 font-mono">hook: {result.hookAddress} · rpcSimulated: {String(result.rpcSimulated)}</p>
          </details>
        </section>
      )}

      <section className="rounded-lg border border-slate-800 bg-[#0a1019] p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-mono text-sm font-bold text-white">Recent DarwinFeeHook events</h2>
          <button onClick={() => void load()} className="rounded border border-slate-700 px-2 py-1 text-xs text-slate-300 hover:bg-slate-800">
            Refresh
          </button>
        </div>
        {eventsError ? (
          <p data-testid="events-error" className="text-sm text-amber-300">Indexer unavailable: {eventsError}</p>
        ) : loadingEvents ? (
          <p className="text-sm text-slate-400">Loading events…</p>
        ) : events.length === 0 ? (
          <p className="text-sm text-slate-400">No hook events indexed yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table data-testid="hook-events-table" className="w-full text-left font-mono text-xs">
              <thead className="text-slate-500">
                <tr>
                  <th className="py-1 pr-3">Event</th>
                  <th className="pr-3">Agent</th>
                  <th className="pr-3">Fee bps</th>
                  <th className="pr-3">Rebate</th>
                  <th className="pr-3">Reason</th>
                  <th className="pr-3">Time</th>
                  <th>Tx</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev, i) => (
                  <tr key={ev.id ?? `${ev.txHash}-${i}`} className="border-t border-slate-800">
                    <td className={`py-1 pr-3 ${ev.eventType === 'QuoteRejected' ? 'text-red-400' : 'text-emerald-300'}`}>
                      {ev.eventType}
                    </td>
                    <td className="pr-3">{ev.agentName ?? ev.agentNode.slice(0, 12)}</td>
                    <td className="pr-3">{ev.feeBps}</td>
                    <td className="pr-3">{ev.rebateAmount ?? '—'}</td>
                    <td className="pr-3">{ev.reason ?? '—'}</td>
                    <td className="pr-3">{new Date(ev.timestamp).toLocaleString()}</td>
                    <td>
                      <a
                        href={ev.etherscanUrl ?? buildEtherscanTxUrl(ev.txHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-emerald-400 hover:underline"
                      >
                        {ev.txHash.slice(0, 10)}…
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
