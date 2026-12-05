'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { getIndexerBaseUrl } from '@/lib/api';
import type { FleetAgent, QuoteBuyResponse } from '@/lib/types';

interface Eip1193Provider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

export default function BuyQuotePage() {
  const [agents, setAgents] = useState<FleetAgent[]>([]);
  const [loadingAgents, setLoadingAgents] = useState<boolean>(true);

  const [paymentMode, setPaymentMode] = useState<'external' | 'test'>('external');
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);

  const [pool, setPool] = useState<string>('ETH-USDC-v4');
  const [side, setSide] = useState<string>('zeroForOne');
  const [size, setSize] = useState<string>('1.0');
  const [selectedAgent, setSelectedAgent] = useState<string>('');

  const [inspecting, setInspecting] = useState<boolean>(false);
  const [purchasing, setPurchasing] = useState<boolean>(false);
  const [quoteState, setQuoteState] = useState<QuoteBuyResponse | null>(null);

  const loadLiveAgents = useCallback(async () => {
    setLoadingAgents(true);
    try {
      const res = await fetch(`${getIndexerBaseUrl()}/v1/fleet`, { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { agents?: FleetAgent[] };
        const list = data.agents ?? [];
        setAgents(list);
        if (list.length > 0 && !selectedAgent) {
          const alive = list.find((a) => a.status === 'alive') ?? list[0];
          if (alive) setSelectedAgent(alive.ensName);
        }
      }
    } catch {
      setAgents([]);
    } finally {
      setLoadingAgents(false);
    }
  }, [selectedAgent]);

  useEffect(() => {
    void loadLiveAgents();
  }, [loadLiveAgents]);

  const connectWallet = async () => {
    setWalletError(null);
    if (typeof window === 'undefined' || !window.ethereum) {
      setWalletError(
        'No EIP-1193 browser wallet (window.ethereum) detected. Install MetaMask/Rabby or switch to Capped Test Burner Mode.',
      );
      return;
    }
    try {
      const accounts = (await window.ethereum.request({
        method: 'eth_requestAccounts',
      })) as string[];
      if (accounts && accounts[0]) {
        setWalletAddress(accounts[0]);
      }
    } catch (err) {
      setWalletError(err instanceof Error ? err.message : String(err));
    }
  };

  const inspect402Requirements = async () => {
    setInspecting(true);
    setQuoteState(null);
    try {
      const res = await fetch('/api/quote/buy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'inspect',
          pool,
          side,
          size,
          agent: selectedAgent,
          mode: paymentMode,
        }),
      });
      const data = (await res.json()) as QuoteBuyResponse;
      setQuoteState(data);
    } catch (err) {
      setQuoteState({
        step: '402_inspection',
        mode: paymentMode,
        statusCode: 503,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setInspecting(false);
    }
  };

  const completeX402Purchase = async () => {
    setPurchasing(true);
    try {
      let xPaymentHeader: string | undefined;

      if (paymentMode === 'external') {
        if (!window.ethereum || !walletAddress) {
          setWalletError('Please connect your browser wallet first to sign the x402 payment.');
          setPurchasing(false);
          return;
        }
        const option = quoteState?.paymentRequirements?.accepts?.[0];
        const nowSec = Math.floor(Date.now() / 1000);
        const authorization = {
          from: walletAddress,
          to: option?.payTo ?? walletAddress,
          value: option?.maxAmountRequired ?? '1000',
          validAfter: String(nowSec - 60),
          validBefore: String(nowSec + 300),
          nonce: `0x${Date.now().toString(16).padStart(64, '0')}`,
          pool,
          side,
          size,
          agent: selectedAgent,
        };
        const msgHex = `0x${Array.from(new TextEncoder().encode(JSON.stringify(authorization)))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')}`;
        const signature = (await window.ethereum.request({
          method: 'personal_sign',
          params: [msgHex, walletAddress],
        })) as string;

        const envelope = {
          x402Version: 1,
          scheme: option?.scheme ?? 'exact',
          network: option?.network ?? 'hedera-testnet',
          mode: 'external',
          payload: {
            signature,
            authorization,
          },
        };
        xPaymentHeader = btoa(JSON.stringify(envelope));
      }

      const res = await fetch('/api/quote/buy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pay',
          pool,
          side,
          size,
          agent: selectedAgent,
          mode: paymentMode,
          ...(xPaymentHeader ? { xPaymentHeader } : {}),
        }),
      });
      const data = (await res.json()) as QuoteBuyResponse;
      setQuoteState(data);
    } catch (err) {
      setQuoteState({
        step: '402_inspection',
        mode: paymentMode,
        statusCode: 500,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setPurchasing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#0b121c] p-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-400">
              SPEC §8.3
            </span>
            <h1 className="text-xl font-bold tracking-tight text-white">
              Buy a Signed DarwinFeeHook Quote via x402 Protocol
            </h1>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Inspect live HTTP 402 Payment Required accepts[], pay via browser wallet or capped test burner, and receive an EIP-712 signed QuoteResponse + HCS P&L entry.
          </p>
        </div>

        {/* Mode Switcher */}
        <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 p-1 font-mono text-xs">
          <button
            type="button"
            onClick={() => setPaymentMode('external')}
            className={`rounded-md px-3 py-1.5 font-semibold transition ${
              paymentMode === 'external'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Browser Wallet (External Revenue)
          </button>
          <button
            type="button"
            onClick={() => setPaymentMode('test')}
            className={`rounded-md px-3 py-1.5 font-semibold transition ${
              paymentMode === 'test'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Test Burner (?mode=test)
          </button>
        </div>
      </div>

      {/* Prominent Test Mode Warning Banner */}
      {paymentMode === 'test' && (
        <div className="rounded-xl border-2 border-amber-500/60 bg-amber-950/30 p-4 font-mono">
          <div className="flex items-center gap-2 text-sm font-bold text-amber-300">
            <span>⚠️ TEST TRAFFIC — EXCLUDED FROM JUDGE P&L</span>
          </div>
          <p className="mt-1 text-xs text-amber-200/90">
            Quotes purchased in <code className="rounded bg-amber-500/20 px-1">?mode=test</code> use the server-side capped test burner and are explicitly tagged <code className="rounded bg-amber-500/20 px-1">trafficClass=&quot;test&quot;</code> on Hedera HCS so they are never counted toward agent survival fitness or judge P&L.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Left Column: Quote Configuration & Wallet */}
        <div className="space-y-4 rounded-xl border border-slate-800 bg-[#0b121c] p-5">
          <h2 className="border-b border-slate-800 pb-3 font-mono text-sm font-bold uppercase tracking-wider text-white">
            1. Configure Quote Request & Payer
          </h2>

          {paymentMode === 'external' && (
            <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3.5 font-mono text-xs">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-slate-400">EIP-1193 Browser Wallet</div>
                  <div className="mt-0.5 font-bold text-emerald-300">
                    {walletAddress ?? 'Not Connected'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void connectWallet()}
                  className="rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 font-bold text-emerald-300 hover:bg-emerald-500/25"
                >
                  {walletAddress ? 'Reconnect Wallet' : 'Connect Wallet'}
                </button>
              </div>
              {walletError && (
                <div className="mt-2 text-rose-400">{walletError}</div>
              )}
            </div>
          )}

          <div className="space-y-3 font-mono text-xs">
            <div>
              <label className="block text-slate-400">Quoting Agent (Live from /v1/fleet)</label>
              {loadingAgents ? (
                <div className="mt-1 rounded border border-slate-800 bg-slate-900 px-3 py-2 text-slate-500">
                  Loading live fleet agents...
                </div>
              ) : agents.length > 0 ? (
                <select
                  value={selectedAgent}
                  onChange={(e) => setSelectedAgent(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
                >
                  {agents.map((a) => (
                    <option key={a.ensName} value={a.ensName}>
                      {a.ensName} ({a.status.toUpperCase()} • baseFee {a.genome?.baseFeeBps ?? '?'} bps)
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={selectedAgent}
                  onChange={(e) => setSelectedAgent(e.target.value)}
                  placeholder="Enter agent ENS name (e.g. alpha.fleet.darwinpool.eth)"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
                />
              )}
            </div>

            <div>
              <label className="block text-slate-400">Uniswap v4 Pool ID / Pair</label>
              <input
                type="text"
                value={pool}
                onChange={(e) => setPool(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400">Swap Direction</label>
                <select
                  value={side}
                  onChange={(e) => setSide(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
                >
                  <option value="zeroForOne">zeroForOne (Sell Token0 → Token1)</option>
                  <option value="oneForZero">oneForZero (Sell Token1 → Token0)</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400">Swap Size</label>
                <input
                  type="text"
                  value={size}
                  onChange={(e) => setSize(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              disabled={inspecting}
              onClick={() => void inspect402Requirements()}
              className="rounded-lg border border-cyan-500/50 bg-cyan-500/15 px-4 py-2 font-mono text-xs font-bold text-cyan-300 transition hover:bg-cyan-500/25 disabled:opacity-50"
            >
              {inspecting ? 'Requesting HTTP 402...' : 'Step 1: Inspect HTTP 402 Requirements'}
            </button>

            <button
              type="button"
              disabled={purchasing}
              onClick={() => void completeX402Purchase()}
              className="rounded-lg border border-emerald-500/50 bg-emerald-500/20 px-4 py-2 font-mono text-xs font-bold text-emerald-300 transition hover:bg-emerald-500/30 disabled:opacity-50"
            >
              {purchasing
                ? 'Settling x402 Payment...'
                : paymentMode === 'test'
                  ? 'Step 2: Pay with Test Burner (?mode=test)'
                  : 'Step 2: Sign & Pay via Browser Wallet'}
            </button>
          </div>
        </div>

        {/* Right Column: Live HTTP 402 Inspection & Settled Quote Output */}
        <div className="space-y-4 rounded-xl border border-slate-800 bg-[#0b121c] p-5">
          <h2 className="border-b border-slate-800 pb-3 font-mono text-sm font-bold uppercase tracking-wider text-white">
            2. Live x402 Protocol Inspector & Quote Payload
          </h2>

          {!quoteState && (
            <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-8 text-center font-mono text-xs text-slate-500">
              Click &quot;Step 1: Inspect HTTP 402 Requirements&quot; to query the live x402 Gateway on port 3411.
            </div>
          )}

          {quoteState && (
            <div className="space-y-4 font-mono text-xs">
              <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950 p-3">
                <span>
                  Gateway HTTP Status:{' '}
                  <strong
                    className={
                      quoteState.statusCode === 200
                        ? 'text-emerald-400'
                        : quoteState.statusCode === 402
                          ? 'text-cyan-300'
                          : 'text-rose-400'
                    }
                  >
                    {quoteState.statusCode}
                  </strong>
                </span>
                <span className="uppercase text-slate-400">Step: {quoteState.step}</span>
              </div>

              {quoteState.trafficNotice && (
                <div className="rounded border border-amber-500/40 bg-amber-950/30 p-2.5 text-[11px] font-bold text-amber-300">
                  {quoteState.trafficNotice}
                </div>
              )}

              {quoteState.error && (
                <div className="rounded border border-rose-500/40 bg-rose-950/30 p-3 text-rose-300">
                  {quoteState.error}
                </div>
              )}

              {quoteState.paymentRequirements && (
                <div>
                  <div className="mb-1.5 text-[11px] font-bold uppercase text-cyan-300">
                    HTTP 402 Payment Required • accepts[]
                  </div>
                  <pre className="max-h-56 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 text-[11px] text-slate-200">
                    {JSON.stringify(quoteState.paymentRequirements, null, 2)}
                  </pre>
                </div>
              )}

              {quoteState.quote && (
                <div className="space-y-3 rounded-lg border border-emerald-500/40 bg-emerald-950/20 p-4">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-emerald-300">
                      ✓ EIP-712 Signed DarwinFeeHook Quote Received
                    </span>
                    <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                      Fee: {quoteState.quote.feeBps} bps
                    </span>
                  </div>

                  <div className="space-y-1 text-[11px] text-slate-300">
                    <div>
                      <span className="text-slate-500">Agent Node:</span>{' '}
                      <span className="break-all">{quoteState.quote.agentNode}</span>
                    </div>
                    <div>
                      <span className="text-slate-500">Quote Signer:</span>{' '}
                      <span className="break-all">{quoteState.quote.signerAddress}</span>
                    </div>
                    <div>
                      <span className="text-slate-500">Expiry (Unix):</span>{' '}
                      <span>{quoteState.quote.expiry}</span>
                    </div>
                    <div>
                      <span className="text-slate-500">EIP-712 Signature:</span>{' '}
                      <span className="break-all text-cyan-300">{quoteState.quote.signature}</span>
                    </div>
                    <div>
                      <span className="text-slate-500">ABI-Encoded v4 hookData:</span>{' '}
                      <span className="break-all text-emerald-300">{quoteState.quote.hookData}</span>
                    </div>
                  </div>

                  {/* Settlement & HCS Explorer Links */}
                  <div className="flex flex-wrap items-center gap-3 border-t border-emerald-500/30 pt-3">
                    {quoteState.hashscanTxUrl && (
                      <a
                        href={quoteState.hashscanTxUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded border border-cyan-500/40 bg-cyan-500/15 px-3 py-1 text-[11px] font-bold text-cyan-300 hover:bg-cyan-500/25"
                      >
                        Settlement Tx on HashScan ↗
                      </a>
                    )}
                    {quoteState.hcsSequenceNumber !== null &&
                      quoteState.hcsSequenceNumber !== undefined && (
                        <span className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200">
                          HCS P&L Seq #{quoteState.hcsSequenceNumber}
                        </span>
                      )}
                    {quoteState.hashscanTopicUrl && (
                      <a
                        href={quoteState.hashscanTopicUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded border border-emerald-500/40 bg-emerald-500/15 px-3 py-1 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/25"
                      >
                        HCS Topic on HashScan ↗
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
