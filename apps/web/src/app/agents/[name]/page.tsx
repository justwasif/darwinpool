'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  approveGuardrailAction,
  buildEtherscanTxUrl,
  buildHashscanTopicUrl,
  buildHashscanTxUrl,
  fetchPendingGuardrails,
  formatUsd,
  getIndexerBaseUrl,
} from '@/lib/api';
import type { AgentDetailResponse } from '@/lib/types';

export default function AgentDetailPage() {
  const params = useParams<{ name: string }>();
  const rawName = params?.name ?? '';
  const agentName = decodeURIComponent(rawName);

  const [detail, setDetail] = useState<AgentDetailResponse | null>(null);
  const [pendingGuardrails, setPendingGuardrails] = useState<
    Array<{
      actionId: string;
      agent: string;
      reason: string;
      proposedFeeBps?: number;
      timestamp: string | number;
    }>
  >([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [approvalMsg, setApprovalMsg] = useState<string | null>(null);

  const loadAgent = useCallback(async () => {
    if (!agentName) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `${getIndexerBaseUrl()}/v1/agents/${encodeURIComponent(agentName)}`,
        { cache: 'no-store' },
      );
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from Indexer /v1/agents/${agentName}`);
      }
      const data = (await res.json()) as AgentDetailResponse;
      setDetail(data);

      try {
        const g = await fetchPendingGuardrails();
        setPendingGuardrails(
          g.pending.filter((p) => !p.agent || p.agent === agentName),
        );
      } catch {
        setPendingGuardrails([]);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? `Failed to fetch live agent data from Indexer: ${err.message}`
          : 'Failed to fetch live agent data',
      );
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, [agentName]);

  useEffect(() => {
    void loadAgent();
  }, [loadAgent]);

  const handleApproveGuardrail = async (actionId: string) => {
    setApprovingId(actionId);
    setApprovalMsg(null);
    try {
      await approveGuardrailAction(actionId);
      setApprovalMsg(`Guardrail action ${actionId} approved via x402 Gateway.`);
      await loadAgent();
    } catch (err) {
      setApprovalMsg(
        `Approval failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setApprovingId(null);
    }
  };

  const agent = detail?.agent;
  const pnl = detail?.pnl ?? agent?.pnl;
  const pnlEntries = detail?.pnlEntries ?? [];
  const decisions = detail?.decisions ?? [];
  const reputation = detail?.reputation ?? [];
  const hookEvents = detail?.hookEvents ?? [];

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb + Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#0b121c] p-5">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Link href="/" className="hover:text-emerald-300">
              ← Fleet Tree
            </Link>
            <span>/</span>
            <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-400">
              SPEC §8.2
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="font-mono text-xl font-bold text-white">{agentName}</h1>
            {agent && (
              <span
                className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-bold uppercase ${
                  agent.status === 'alive'
                    ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border border-rose-500/40 bg-rose-500/15 text-rose-300 line-through'
                }`}
              >
                {agent.status}
              </span>
            )}
          </div>
          {agent && (
            <div className="mt-2 flex flex-wrap gap-4 font-mono text-xs text-slate-400">
              <span>Gen: {agent.generation}</span>
              <span>Parent: {agent.parentEnsName ?? 'ROOT'}</span>
              <span>Signer: {agent.signerAddress}</span>
              <span>Hedera: {agent.hederaAccountId}</span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {detail?.links?.hashscanAccount && (
            <a
              href={detail.links.hashscanAccount}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 font-mono text-xs text-cyan-300 hover:border-cyan-500/50"
            >
              HashScan Account ↗
            </a>
          )}
          {detail?.links?.etherscanSigner && (
            <a
              href={detail.links.etherscanSigner}
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-slate-700 bg-slate-800/80 px-3 py-1.5 font-mono text-xs text-emerald-300 hover:border-emerald-500/50"
            >
              Etherscan Signer ↗
            </a>
          )}
          <button
            type="button"
            onClick={() => void loadAgent()}
            className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-1.5 font-mono text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
          >
            Refresh Ledger
          </button>
        </div>
      </div>

      {loading && (
        <div className="rounded-xl border border-slate-800 bg-[#0b121c] p-8 text-center font-mono text-sm text-slate-400">
          Loading live HCS P&L ledger, decisions, and hook events for {agentName}...
        </div>
      )}

      {!loading && error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/20 p-6 font-mono text-xs text-rose-200">
          <div className="font-bold text-rose-300">LIVE INDEXER FETCH FAILED</div>
          <p className="mt-1">{error}</p>
        </div>
      )}

      {!loading && !error && agent && (
        <>
          {/* 1. HCS P&L Breakdown (External vs Excluded Test/Builder Traffic) */}
          <div className="rounded-xl border border-slate-800 bg-[#0b121c] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div>
                <h2 className="font-mono text-sm font-bold uppercase tracking-wider text-white">
                  Hedera HCS P&L Breakdown (Verifiable Survival Fitness)
                </h2>
                <p className="text-xs text-slate-400">
                  Net P&L = External x402 Quote Revenue − (Inference + Data + Gas + Hedge Loss). Test & builder traffic is explicitly isolated and excluded.
                </p>
              </div>
              {detail?.links?.hashscanTopic && (
                <a
                  href={detail.links.hashscanTopic}
                  target="_blank"
                  rel="noreferrer"
                  className="font-mono text-xs text-cyan-400 hover:underline"
                >
                  Inspect HCS P&L Topic on HashScan ↗
                </a>
              )}
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 font-mono">
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-3">
                <div className="text-[10px] uppercase text-emerald-400">External Revenue</div>
                <div className="mt-1 text-base font-bold text-emerald-300">
                  {formatUsd(pnl?.revenue)}
                </div>
                <div className="text-[10px] text-slate-400">
                  {pnl?.entryCount ?? 0} eligible entries
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                <div className="text-[10px] uppercase text-slate-400">Inference Cost</div>
                <div className="mt-1 text-base font-bold text-rose-300">
                  -{formatUsd(pnl?.inferenceCost)}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                <div className="text-[10px] uppercase text-slate-400">Data Cost</div>
                <div className="mt-1 text-base font-bold text-rose-300">
                  -{formatUsd(pnl?.dataCost)}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                <div className="text-[10px] uppercase text-slate-400">Gas & HCS Cost</div>
                <div className="mt-1 text-base font-bold text-rose-300">
                  -{formatUsd(pnl?.gasCost)}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                <div className="text-[10px] uppercase text-slate-400">LVR / Hedge Loss</div>
                <div className="mt-1 text-base font-bold text-rose-300">
                  -{formatUsd(pnl?.hedgeLoss)}
                </div>
              </div>

              <div className="rounded-lg border border-cyan-500/40 bg-cyan-950/20 p-3">
                <div className="text-[10px] uppercase text-cyan-300">Judge Net P&L</div>
                <div
                  className={`mt-1 text-base font-bold ${
                    Number(pnl?.netPnl ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {formatUsd(pnl?.netPnl)}
                </div>
              </div>
            </div>

            {/* Excluded Traffic Separation Banner */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-950/20 p-3 font-mono text-xs">
              <div className="text-amber-300 font-semibold">
                EXCLUDED TEST & BUILDER TRAFFIC (NOT COUNTED IN SURVIVAL FITNESS):
              </div>
              <div className="flex flex-wrap gap-4 text-amber-200">
                <span>
                  Test Quotes: <strong>{pnl?.excludedTestCount ?? 0}</strong> (
                  {formatUsd(pnl?.excludedTestRevenue)})
                </span>
                <span>
                  Builder Self-Traffic: <strong>{pnl?.excludedBuilderCount ?? 0}</strong> (
                  {formatUsd(pnl?.excludedBuilderRevenue)})
                </span>
              </div>
            </div>

            {/* HCS P&L Entry Table */}
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                    <th className="py-2 pr-3">HCS Seq</th>
                    <th className="py-2 pr-3">Timestamp</th>
                    <th className="py-2 pr-3">Class</th>
                    <th className="py-2 pr-3">Category</th>
                    <th className="py-2 pr-3">Net Delta</th>
                    <th className="py-2">Explorer Links</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {pnlEntries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-4 text-center text-slate-500">
                        No live HCS P&L entries recorded yet for {agentName}.
                      </td>
                    </tr>
                  ) : (
                    pnlEntries.map((entry, idx) => {
                      const isTest =
                        entry.trafficClass === 'test' ||
                        entry.mode === 'test' ||
                        entry.trafficClass === 'builder';
                      const seq = entry.hcsSequenceNumber ?? entry.sequenceNumber ?? entry.seq;
                      const hashscanUrl =
                        entry.hashscanUrl ||
                        (entry.txHash ? buildHashscanTxUrl(entry.txHash) : undefined) ||
                        (entry.hcsTopicId ? buildHashscanTopicUrl(entry.hcsTopicId) : undefined);
                      const etherscanUrl =
                        entry.etherscanUrl ||
                        (entry.txHash && entry.txHash.startsWith('0x')
                          ? buildEtherscanTxUrl(entry.txHash)
                          : undefined);

                      return (
                        <tr key={entry.id ?? idx} className="hover:bg-slate-900/40">
                          <td className="py-2 pr-3 text-cyan-300">
                            {seq !== undefined ? `#${seq}` : '—'}
                          </td>
                          <td className="py-2 pr-3 text-slate-400">
                            {String(entry.timestamp)}
                          </td>
                          <td className="py-2 pr-3">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                isTest
                                  ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                  : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              }`}
                            >
                              {entry.trafficClass ?? entry.mode ?? 'external'}
                            </span>
                          </td>
                          <td className="py-2 pr-3 text-slate-200">
                            {entry.category ?? entry.kind ?? 'quote_settlement'}
                          </td>
                          <td className="py-2 pr-3 font-bold text-slate-100">
                            {formatUsd(entry.netDelta ?? entry.revenue ?? entry.amount)}
                          </td>
                          <td className="py-2 flex gap-2">
                            {hashscanUrl && (
                              <a
                                href={hashscanUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-cyan-400 hover:underline"
                              >
                                HashScan ↗
                              </a>
                            )}
                            {etherscanUrl && (
                              <a
                                href={etherscanUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-emerald-400 hover:underline"
                              >
                                Etherscan ↗
                              </a>
                            )}
                            {!hashscanUrl && !etherscanUrl && (
                              <span className="text-slate-600">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* 2. Genome Parameters + Decision Audit Log with Guardrail Approvals */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Genome Parameters Viewer */}
            <div className="rounded-xl border border-slate-800 bg-[#0b121c] p-5">
              <h2 className="border-b border-slate-800 pb-3 font-mono text-sm font-bold uppercase tracking-wider text-white">
                ENSv2 Genome v1 Parameters
              </h2>
              <div className="mt-4 space-y-2.5 font-mono text-xs">
                {Object.entries(agent.genome ?? {}).map(([k, v]) => (
                  <div
                    key={k}
                    className="flex items-center justify-between rounded border border-slate-800/80 bg-slate-950/60 px-3 py-2"
                  >
                    <span className="text-slate-400">{k}</span>
                    <span className="font-bold text-emerald-300">{String(v)}</span>
                  </div>
                ))}
                {Object.keys(agent.genome ?? {}).length === 0 && (
                  <div className="text-slate-500">No genome parameters found.</div>
                )}
              </div>
            </div>

            {/* Decision Audit Log & Guardrails */}
            <div className="rounded-xl border border-slate-800 bg-[#0b121c] p-5 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <h2 className="font-mono text-sm font-bold uppercase tracking-wider text-white">
                    Decision Audit Log & Guardrail Status
                  </h2>
                  <p className="text-xs text-slate-400">
                    Out-of-bounds fee or hedge actions require human operator approval via POST /v1/guardrails/:actionId/approve.
                  </p>
                </div>
              </div>

              {approvalMsg && (
                <div className="mt-3 rounded border border-cyan-500/40 bg-cyan-950/30 p-2.5 font-mono text-xs text-cyan-200">
                  {approvalMsg}
                </div>
              )}

              {/* Pending Guardrail Actions */}
              {pendingGuardrails.length > 0 && (
                <div className="mt-4 space-y-2 rounded-lg border border-amber-500/40 bg-amber-950/20 p-3">
                  <div className="font-mono text-xs font-bold uppercase text-amber-300">
                    Pending Human-in-the-Loop Guardrail Actions ({pendingGuardrails.length})
                  </div>
                  {pendingGuardrails.map((item) => (
                    <div
                      key={item.actionId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-500/30 bg-slate-950/70 p-2.5 font-mono text-xs"
                    >
                      <div>
                        <div className="font-bold text-white">
                          Action #{item.actionId} • Proposed Fee: {item.proposedFeeBps ?? '—'} bps
                        </div>
                        <div className="text-[11px] text-amber-200/80">{item.reason}</div>
                      </div>
                      <button
                        type="button"
                        disabled={approvingId === item.actionId}
                        onClick={() => void handleApproveGuardrail(item.actionId)}
                        className="rounded border border-emerald-500/50 bg-emerald-500/20 px-3 py-1 font-mono text-xs font-bold text-emerald-300 hover:bg-emerald-500/30 disabled:opacity-50"
                      >
                        {approvingId === item.actionId ? 'Approving...' : 'Approve Action'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-4 space-y-2.5 max-h-80 overflow-y-auto">
                {decisions.length === 0 ? (
                  <div className="py-6 text-center font-mono text-xs text-slate-500">
                    No decision audit log entries returned from Indexer for {agentName}.
                  </div>
                ) : (
                  decisions.map((dec) => {
                    const isPending = dec.guardrailStatus === 'pending_approval';
                    const actionId = dec.actionId ?? dec.id;
                    return (
                      <div
                        key={dec.id}
                        className="rounded-lg border border-slate-800 bg-slate-900/50 p-3 font-mono text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-cyan-300">
                              Proposed Fee: {dec.proposedFeeBps ?? '—'} bps
                            </span>
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                                dec.guardrailStatus === 'passed' ||
                                dec.guardrailStatus === 'approved'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : isPending
                                    ? 'bg-amber-500/20 text-amber-300'
                                    : 'bg-rose-500/20 text-rose-300'
                              }`}
                            >
                              {dec.guardrailStatus}
                            </span>
                          </div>
                          <span className="text-[11px] text-slate-500">
                            {String(dec.timestamp)}
                          </span>
                        </div>

                        {dec.rationale && (
                          <div className="mt-1.5 text-slate-300">{dec.rationale}</div>
                        )}
                        {dec.guardrailReason && (
                          <div className="mt-1 text-[11px] text-amber-300">
                            Guardrail note: {dec.guardrailReason}
                          </div>
                        )}

                        <div className="mt-2 flex items-center justify-between">
                          <div className="flex gap-3 text-[11px]">
                            {dec.hashscanUrl && (
                              <a
                                href={dec.hashscanUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-cyan-400 hover:underline"
                              >
                                HashScan ↗
                              </a>
                            )}
                            {dec.txHash && (
                              <a
                                href={buildHashscanTxUrl(dec.txHash)}
                                target="_blank"
                                rel="noreferrer"
                                className="text-cyan-400 hover:underline"
                              >
                                Tx: {dec.txHash.slice(0, 12)}... ↗
                              </a>
                            )}
                          </div>

                          {isPending && actionId && (
                            <button
                              type="button"
                              disabled={approvingId === actionId}
                              onClick={() => void handleApproveGuardrail(actionId)}
                              className="rounded border border-emerald-500/50 bg-emerald-500/20 px-2.5 py-1 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/30"
                            >
                              {approvingId === actionId
                                ? 'Approving...'
                                : 'Human Approve Guardrail'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* 3. Counterparty Reputation Table + DarwinFeeHook Rebates */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Counterparty Reputation */}
            <div className="rounded-xl border border-slate-800 bg-[#0b121c] p-5">
              <h2 className="border-b border-slate-800 pb-3 font-mono text-sm font-bold uppercase tracking-wider text-white">
                ERC-8004 Counterparty Reputation & Toxicity
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                      <th className="py-2 pr-2">Counterparty</th>
                      <th className="py-2 pr-2">Swaps</th>
                      <th className="py-2 pr-2">Toxic / Benign</th>
                      <th className="py-2 pr-2">Toxicity Score</th>
                      <th className="py-2">Markout (bps)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {reputation.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-4 text-center text-slate-500">
                          No counterparty feedback records logged yet.
                        </td>
                      </tr>
                    ) : (
                      reputation.map((rep) => (
                        <tr key={rep.counterparty}>
                          <td className="py-2 pr-2 text-slate-200">
                            {rep.counterparty.slice(0, 10)}...
                          </td>
                          <td className="py-2 pr-2">{rep.swapCount}</td>
                          <td className="py-2 pr-2">
                            <span className="text-rose-400">{rep.toxicCount}</span> /{' '}
                            <span className="text-emerald-400">{rep.benignCount}</span>
                          </td>
                          <td className="py-2 pr-2 font-bold text-amber-300">
                            {rep.toxicityScore}
                          </td>
                          <td className="py-2">{rep.avgRealizedMarkoutBps} bps</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* DarwinFeeHook Rebates & Events */}
            <div className="rounded-xl border border-slate-800 bg-[#0b121c] p-5">
              <h2 className="border-b border-slate-800 pb-3 font-mono text-sm font-bold uppercase tracking-wider text-white">
                DarwinFeeHook Events & Accrued Rebates
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                      <th className="py-2 pr-2">Event</th>
                      <th className="py-2 pr-2">Fee</th>
                      <th className="py-2 pr-2">Rebate</th>
                      <th className="py-2">Etherscan Tx</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {hookEvents.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-4 text-center text-slate-500">
                          No DarwinFeeHook events recorded yet for this agent node.
                        </td>
                      </tr>
                    ) : (
                      hookEvents.map((ev, idx) => {
                        const txUrl =
                          ev.etherscanUrl ||
                          (ev.txHash ? buildEtherscanTxUrl(ev.txHash) : undefined);
                        return (
                          <tr key={ev.id ?? idx}>
                            <td className="py-2 pr-2">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  ev.eventType === 'QuoteRejected'
                                    ? 'bg-rose-500/20 text-rose-300'
                                    : 'bg-emerald-500/20 text-emerald-300'
                                }`}
                              >
                                {ev.eventType}
                              </span>
                            </td>
                            <td className="py-2 pr-2 text-cyan-300">{ev.feeBps} bps</td>
                            <td className="py-2 pr-2 text-emerald-300">
                              {ev.rebateAmount ?? '0'}
                            </td>
                            <td className="py-2">
                              {txUrl ? (
                                <a
                                  href={txUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-emerald-400 hover:underline"
                                >
                                  {ev.txHash.slice(0, 10)}... ↗
                                </a>
                              ) : (
                                '—'
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
