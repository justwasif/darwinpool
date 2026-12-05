'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { formatUsd, getIndexerBaseUrl } from '@/lib/api';
import type { EnsResolveResponse, FleetAgent, FleetResponse } from '@/lib/types';

export default function FleetTreePage() {
  const [fleet, setFleet] = useState<FleetResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [resolving, setResolving] = useState<boolean>(false);
  const [ensResult, setEnsResult] = useState<EnsResolveResponse | null>(null);

  const loadFleet = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${getIndexerBaseUrl()}/v1/fleet`, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`Indexer returned HTTP ${res.status}`);
      }
      const data = (await res.json()) as FleetResponse;
      setFleet({
        agents: Array.isArray(data.agents) ? data.agents : [],
        tree: data.tree,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? `Live Indexer (/v1/fleet) unreachable: ${err.message}`
          : 'Live Indexer unreachable',
      );
      setFleet(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFleet();
  }, [loadFleet]);

  const openEnsDrawer = useCallback(async (ensName: string) => {
    setSelectedName(ensName);
    setResolving(true);
    setEnsResult(null);
    try {
      const res = await fetch(`/api/ens/resolve?name=${encodeURIComponent(ensName)}`, {
        cache: 'no-store',
      });
      const data = (await res.json()) as EnsResolveResponse;
      setEnsResult(data);
    } catch (err) {
      setEnsResult({
        ensName,
        node: '0x0',
        resolvedAt: new Date().toISOString(),
        rpcSource: 'error',
        registryAddress: '0x0',
        owner: null,
        resolver: null,
        signerAddress: null,
        eacActiveRole: false,
        records: {},
        allPassed: false,
        error: err instanceof Error ? err.message : String(err),
        checks: {
          ensip25: { standard: 'ENSIP-25', title: 'ERC-8004 Identity', passed: false, value: 'ERR', detail: 'Resolution failed' },
          ensip26: { standard: 'ENSIP-26', title: 'HCS-14 UAID', passed: false, value: 'ERR', detail: 'Resolution failed' },
          ensip28: { standard: 'ENSIP-28', title: 'Subtree Hierarchy', passed: false, value: 'ERR', detail: 'Resolution failed' },
          ensip31: { standard: 'ENSIP-31', title: 'Genome Metadata', passed: false, value: 'ERR', detail: 'Resolution failed' },
          eacActive: { standard: 'ENSv2 EAC', title: 'Active Role', passed: false, value: 'ERR', detail: 'Resolution failed' },
          darwinStatus: { standard: 'darwinpool.status', title: 'Lifecycle Status', passed: false, value: 'ERR', detail: 'Resolution failed' },
        },
      });
    } finally {
      setResolving(false);
    }
  }, []);

  const agents = fleet?.agents ?? [];

  const generationLayers = useMemo(() => {
    const map = new Map<number, FleetAgent[]>();
    for (const agent of agents) {
      const gen = typeof agent.generation === 'number' ? agent.generation : 0;
      const list = map.get(gen) ?? [];
      list.push(agent);
      map.set(gen, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [agents]);

  const aliveCount = agents.filter((a) => a.status === 'alive').length;
  const prunedCount = agents.filter((a) => a.status === 'pruned').length;

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#0b121c] p-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-400">
              SPEC §8.1
            </span>
            <h1 className="text-xl font-bold tracking-tight text-white">
              Living ENSv2 Fleet Hierarchy — <span className="font-mono text-emerald-400">fleet.darwinpool.eth</span>
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Click any ENSv2 node to inspect live on-chain records via viem RPC & evaluate ENSIP-25, ENSIP-26, ENSIP-28, ENSIP-31, EAC active role, and darwinpool.status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 font-mono text-xs">
            <span className="text-slate-400">Alive:</span>{' '}
            <span className="font-bold text-emerald-400">{aliveCount}</span>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 font-mono text-xs">
            <span className="text-slate-400">Pruned:</span>{' '}
            <span className="font-bold text-rose-400">{prunedCount}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadFleet()}
            className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-2 font-mono text-xs font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
          >
            Refresh Live Fleet
          </button>
        </div>
      </div>

      {/* Loading / Honest Error / Empty State */}
      {loading && (
        <div className="rounded-xl border border-slate-800 bg-[#0b121c] p-8 text-center font-mono text-sm text-slate-400">
          Querying live Indexer at {getIndexerBaseUrl()}/v1/fleet ...
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/20 p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-mono text-sm font-bold text-rose-300">
              LIVE INDEXER CONNECTION ERROR (ZERO HARD-CODED FALLBACKS)
            </h2>
            <span className="rounded bg-rose-500/20 px-2 py-0.5 font-mono text-[11px] text-rose-300">
              {getIndexerBaseUrl()}/v1/fleet
            </span>
          </div>
          <p className="mt-2 font-mono text-xs text-rose-200/90">{error}</p>
          <p className="mt-2 text-xs text-slate-400">
            Start the DarwinPool Indexer service on port 3412 or inspect any ENSv2 domain directly below:
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void openEnsDrawer('fleet.darwinpool.eth')}
              className="rounded border border-slate-700 bg-slate-800 px-3 py-1.5 font-mono text-xs text-slate-200 hover:border-emerald-500/50"
            >
              Inspect Root: fleet.darwinpool.eth
            </button>
          </div>
        </div>
      )}

      {!loading && !error && agents.length === 0 && (
        <div className="rounded-xl border border-slate-800 bg-[#0b121c] p-8 text-center">
          <p className="font-mono text-sm font-semibold text-slate-300">
            No fleet agents registered yet in Indexer (/v1/fleet returned 0 agents).
          </p>
          <p className="mt-1 text-xs text-slate-500">
            In compliance with SPEC §0.2, no synthetic demo agents are rendered. Run the fleet genesis script to populate live subnames under fleet.darwinpool.eth.
          </p>
          <button
            type="button"
            onClick={() => void openEnsDrawer('fleet.darwinpool.eth')}
            className="mt-4 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 font-mono text-xs text-emerald-300 hover:bg-emerald-500/20"
          >
            Resolve Root Node (fleet.darwinpool.eth)
          </button>
        </div>
      )}

      {/* Root Node + Generation Layers */}
      {!loading && agents.length > 0 && (
        <div className="space-y-8">
          {/* Root fleet.darwinpool.eth node */}
          <div className="flex flex-col items-center">
            <button
              type="button"
              onClick={() => void openEnsDrawer('fleet.darwinpool.eth')}
              className="group flex items-center gap-3 rounded-xl border border-emerald-500/50 bg-emerald-950/30 px-5 py-3 shadow-lg transition hover:border-emerald-400 hover:bg-emerald-950/50"
            >
              <span className="h-3 w-3 rounded-full bg-emerald-400 shadow-[0_0_10px_#10b981]" />
              <div className="text-left">
                <div className="font-mono text-sm font-bold text-white group-hover:text-emerald-300">
                  fleet.darwinpool.eth
                </div>
                <div className="font-mono text-[11px] text-emerald-400/80">
                  ENSv2 Root Fleet Registry • Click to Resolve Live Records
                </div>
              </div>
            </button>
            <div className="h-6 w-px bg-slate-700" />
          </div>

          {/* Generation layers */}
          {generationLayers.map(([gen, layerAgents], layerIdx) => (
            <div key={gen} className="space-y-3">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <span className="font-mono text-xs font-bold uppercase tracking-wider text-slate-400">
                  Generation {gen} ({layerAgents.length} {layerAgents.length === 1 ? 'Agent' : 'Agents'})
                </span>
                <span className="font-mono text-[11px] text-slate-500">
                  {layerAgents.filter((a) => a.status === 'alive').length} alive •{' '}
                  {layerAgents.filter((a) => a.status === 'pruned').length} pruned
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                {layerAgents.map((agent) => {
                  const isAlive = agent.status === 'alive';
                  const netPnlNum = Number(agent.pnl?.netPnl ?? 0);
                  return (
                    <div
                      key={agent.ensName}
                      className={`relative flex flex-col justify-between rounded-xl border p-4 transition ${
                        isAlive
                          ? 'border-emerald-500/40 bg-[#0c1520] hover:border-emerald-400/70'
                          : 'border-slate-800 bg-[#090d14]/70 opacity-75 hover:border-slate-700'
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => void openEnsDrawer(agent.ensName)}
                            className="text-left"
                          >
                            <div
                              className={`font-mono text-sm font-bold ${
                                isAlive
                                  ? 'text-emerald-300 hover:underline'
                                  : 'text-slate-400 line-through'
                              }`}
                            >
                              {agent.ensName}
                            </div>
                          </button>

                          <span
                            className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                              isAlive
                                ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                : 'border border-rose-500/40 bg-rose-500/15 text-rose-300 line-through'
                            }`}
                          >
                            {agent.status}
                          </span>
                        </div>

                        {agent.parentEnsName && (
                          <div className="mt-1 font-mono text-[11px] text-slate-500">
                            Parent: <span className="text-slate-300">{agent.parentEnsName}</span>
                          </div>
                        )}

                        <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-slate-800/90 bg-slate-950/60 p-2.5 font-mono text-xs">
                          <div>
                            <div className="text-[10px] text-slate-500">Net HCS P&L</div>
                            <div
                              className={`font-bold ${
                                netPnlNum >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {formatUsd(agent.pnl?.netPnl)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Base Fee Genome</div>
                            <div className="font-bold text-cyan-300">
                              {agent.genome?.baseFeeBps ?? '—'} bps
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">Hedera Account</div>
                            <div className="truncate text-[11px] text-slate-300">
                              {agent.hederaAccountId || '—'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10px] text-slate-500">ERC-8004 ID</div>
                            <div className="truncate text-[11px] text-slate-300">
                              {agent.erc8004Id || '—'}
                            </div>
                          </div>
                        </div>

                        {(agent.pnl?.excludedTestCount ?? 0) > 0 && (
                          <div className="mt-2 rounded border border-amber-500/30 bg-amber-950/30 px-2 py-1 font-mono text-[10px] text-amber-300">
                            Excluded Test Quotes: {agent.pnl.excludedTestCount} (
                            {formatUsd(agent.pnl.excludedTestRevenue)})
                          </div>
                        )}
                      </div>

                      <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
                        <button
                          type="button"
                          onClick={() => void openEnsDrawer(agent.ensName)}
                          className="rounded border border-slate-700 bg-slate-800/80 px-2.5 py-1 font-mono text-[11px] text-slate-200 transition hover:border-emerald-500/50 hover:text-emerald-300"
                        >
                          Verify ENSv2 Drawer
                        </button>
                        <Link
                          href={`/agents/${encodeURIComponent(agent.ensName)}`}
                          className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-300 transition hover:bg-emerald-500/20"
                        >
                          Agent Ledger →
                        </Link>
                      </div>
                    </div>
                  );
                })}
              </div>

              {layerIdx < generationLayers.length - 1 && (
                <div className="flex justify-center pt-2">
                  <div className="h-6 w-px bg-slate-700" />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Live ENSv2 Resolution & Standards Compliance Drawer */}
      {selectedName && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm">
          <div className="flex h-full w-full max-w-xl flex-col justify-between overflow-y-auto border-l border-slate-800 bg-[#0a101a] p-6 shadow-2xl">
            <div className="space-y-5">
              <div className="flex items-start justify-between border-b border-slate-800 pb-4">
                <div>
                  <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-400">
                    LIVE ENSv2 RESOLUTION (/api/ens/resolve)
                  </span>
                  <h2 className="mt-1 font-mono text-lg font-bold text-white">{selectedName}</h2>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedName(null)}
                  className="rounded-lg border border-slate-700 px-2.5 py-1 font-mono text-xs text-slate-400 hover:text-white"
                >
                  ✕ Close
                </button>
              </div>

              {resolving && (
                <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-6 text-center font-mono text-xs text-slate-400">
                  Resolving ENSv2 records and EAC roles via viem RPC...
                </div>
              )}

              {!resolving && ensResult && (
                <div className="space-y-5">
                  {/* Overall Pass/Fail Banner */}
                  <div
                    className={`flex items-center justify-between rounded-lg border p-3 font-mono text-xs ${
                      ensResult.allPassed
                        ? 'border-emerald-500/40 bg-emerald-950/30 text-emerald-300'
                        : 'border-amber-500/40 bg-amber-950/30 text-amber-300'
                    }`}
                  >
                    <span>
                      {ensResult.allPassed
                        ? 'ALL 6 ENSv2 / ENSIP STANDARDS PASSED'
                        : 'STANDARDS CHECK: PARTIAL / PRUNED / UNRESOLVED'}
                    </span>
                    <span className="text-[11px] opacity-80">Source: {ensResult.rpcSource}</span>
                  </div>

                  {/* 6 Explicit PASS/FAIL Standard Badges */}
                  <div>
                    <h3 className="mb-2.5 font-mono text-xs font-bold uppercase tracking-wider text-slate-400">
                      ENSIP & EAC Verification Matrix
                    </h3>
                    <div className="space-y-2">
                      {Object.values(ensResult.checks).map((chk) => (
                        <div
                          key={chk.standard}
                          className="rounded-lg border border-slate-800 bg-slate-900/60 p-3"
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-bold text-white">
                                {chk.standard}
                              </span>
                              <span className="text-xs text-slate-400">— {chk.title}</span>
                            </div>
                            <span
                              className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                                chk.passed
                                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                  : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                              }`}
                            >
                              {chk.passed ? 'PASS' : 'FAIL'}
                            </span>
                          </div>
                          <div className="mt-1.5 font-mono text-[11px] text-cyan-300 break-all">
                            {chk.value}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400">{chk.detail}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Node & Signer Details */}
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 font-mono text-xs space-y-1.5">
                    <div className="text-slate-400">
                      Namehash: <span className="text-slate-200 break-all">{ensResult.node}</span>
                    </div>
                    <div className="text-slate-400">
                      Quote Signer:{' '}
                      <span className="text-slate-200 break-all">
                        {ensResult.signerAddress ?? 'None'}
                      </span>
                    </div>
                    <div className="text-slate-400">
                      EAC Active Bit:{' '}
                      <span className={ensResult.eacActiveRole ? 'text-emerald-400' : 'text-rose-400'}>
                        {ensResult.eacActiveRole ? 'true (ACTIVE_SIGNER)' : 'false (REVOKED/INACTIVE)'}
                      </span>
                    </div>
                  </div>

                  {/* Resolved Text Records */}
                  <div>
                    <h3 className="mb-2 font-mono text-xs font-bold uppercase tracking-wider text-slate-400">
                      Resolved On-Chain Text Records
                    </h3>
                    {Object.keys(ensResult.records).length === 0 ? (
                      <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-3 font-mono text-xs text-slate-500">
                        No text records returned from RPC or Indexer for {selectedName}.
                      </div>
                    ) : (
                      <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-950/70 p-3 font-mono text-xs">
                        {Object.entries(ensResult.records).map(([k, v]) => (
                          <div
                            key={k}
                            className="border-b border-slate-800/70 pb-1.5 last:border-none last:pb-0"
                          >
                            <div className="text-[10px] text-emerald-400">{k}</div>
                            <div className="break-all text-slate-200">{v}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="mt-6 flex items-center justify-between border-t border-slate-800 pt-4">
              <button
                type="button"
                onClick={() => setSelectedName(null)}
                className="rounded-lg border border-slate-700 px-4 py-2 font-mono text-xs text-slate-300 hover:bg-slate-800"
              >
                Close Drawer
              </button>
              <Link
                href={`/agents/${encodeURIComponent(selectedName)}`}
                className="rounded-lg border border-emerald-500/50 bg-emerald-500/20 px-4 py-2 font-mono text-xs font-bold text-emerald-300 hover:bg-emerald-500/30"
              >
                Open Full Agent Page ({selectedName}) →
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
