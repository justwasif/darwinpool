import { describe, expect, it } from 'vitest';
import type { PnlLedgerEntry } from '@darwinpool/shared';
import { X402Buyer, X402BudgetExceededError, X402PaymentRejectedError, type ParsedX402Challenge } from '../src/x402Buyer.js';

function challengeBody(payTo = '0x00000000000000000000000000000000000abc') {
  return JSON.stringify({
    accepts: [
      {
        scheme: 'exact',
        network: 'hedera-testnet',
        maxAmountRequired: '2500',
        asset: 'USDC',
        payTo,
        resource: 'https://seller.example/inference',
        extra: { decimals: 6 },
      },
    ],
  });
}

function makeHcs() {
  const pnl: PnlLedgerEntry[] = [];
  return {
    pnl,
    publishPnlEntry: async (entry: PnlLedgerEntry) => {
      pnl.push(entry);
      return { txId: `tx-${pnl.length}` };
    },
    publishDecisionEntry: async () => ({ txId: 'tx-decision' }),
  };
}

describe('X402Buyer', () => {
  it('parses the 402 challenge, pays, retries with PAYMENT-SIGNATURE and logs the real cost to HCS', async () => {
    const hcs = makeHcs();
    const seen: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetcher: typeof fetch = async (url, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seen.push({ url: String(url), headers });
      if (!headers['PAYMENT-SIGNATURE']) {
        return new Response(challengeBody(), { status: 402, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ answer: '42' }), { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const payer = {
      agentAccountId: '0.0.1234',
      pay: async (challenge: ParsedX402Challenge) => ({
        paymentSignatureHeader: '0xsignature',
        txId: 'hedera-tx-1',
        amountUsdc: challenge.amountUsdc,
        asset: challenge.requirement.asset,
        payTo: challenge.requirement.payTo,
        chain: 'hedera-testnet',
      }),
    };

    const buyer = new X402Buyer({ agent: 'agent-1.fleet.darwinpool.eth', payer, hcs, fetcher, now: () => 1_000_000 });
    const result = await buyer.buyResource<{ answer: string }>({
      url: 'https://seller.example/inference',
      category: 'inference',
      maxBudgetUsdc: 0.01,
      method: 'POST',
      body: { prompt: 'hi' },
    });

    expect(seen).toHaveLength(2);
    expect(seen[0]!.headers['PAYMENT-SIGNATURE']).toBeUndefined();
    expect(seen[1]!.headers['PAYMENT-SIGNATURE']).toBe('0xsignature');
    expect(result.data.answer).toBe('42');
    expect(result.costUsdc).toBeCloseTo(0.0025, 8);
    expect(hcs.pnl).toHaveLength(1);
    expect(hcs.pnl[0]!.category).toBe('inference');
    expect(hcs.pnl[0]!.kind).toBe('cost');
    expect(hcs.pnl[0]!.amount).toBeCloseTo(0.0025, 8);
    expect(hcs.pnl[0]!.counterparty).toBe('0x00000000000000000000000000000000000abc');
    expect(hcs.pnl[0]!.txId).toBe('hedera-tx-1');
  });

  it('refuses to pay when the challenge exceeds the per-call budget cap', async () => {
    const hcs = makeHcs();
    const fetcher: typeof fetch = async () =>
      new Response(challengeBody(), { status: 402, headers: { 'content-type': 'application/json' } });
    const payer = {
      agentAccountId: '0.0.1234',
      pay: async () => {
        throw new Error('must not pay');
      },
    };
    const buyer = new X402Buyer({ agent: 'agent-1', payer, hcs, fetcher });
    await expect(
      buyer.buyResource({ url: 'https://seller.example/data', category: 'data', maxBudgetUsdc: 0.0001 }),
    ).rejects.toBeInstanceOf(X402BudgetExceededError);
    expect(hcs.pnl).toHaveLength(0);
  });

  it('refuses builder-controlled sellers', async () => {
    const hcs = makeHcs();
    const payTo = '0x00000000000000000000000000000000000abc';
    const fetcher: typeof fetch = async () =>
      new Response(challengeBody(payTo), { status: 402, headers: { 'content-type': 'application/json' } });
    const payer = { agentAccountId: '0.0.1234', pay: async () => { throw new Error('must not pay'); } };
    const buyer = new X402Buyer({ agent: 'agent-1', payer, hcs, fetcher, builderAddresses: [payTo] });
    await expect(
      buyer.buyResource({ url: 'https://builder.example/data', category: 'data', maxBudgetUsdc: 1 }),
    ).rejects.toBeInstanceOf(X402PaymentRejectedError);
  });

  it('falls back to Gemini REST inference and logs the token cost to HCS', async () => {
    const hcs = makeHcs();
    const fetcher: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          responseId: 'resp-1',
          candidates: [{ content: { parts: [{ text: JSON.stringify({ toxicityAdjustment: 0.05, feeAdjustmentPips: 120, confidence: 0.8, rationale: 'ok' }) }] } }],
          usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 500 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    const payer = { agentAccountId: '0.0.1234', pay: async () => { throw new Error('must not pay'); } };
    const buyer = new X402Buyer({ agent: 'agent-1', payer, hcs, fetcher, geminiApiKey: 'k' });
    const result = await buyer.buyInference({ model: 'gemini-2.5-flash-lite', prompt: 'p', maxBudgetUsdc: 1 });
    expect(result.provider).toBe('gemini');
    expect(result.data.toxicityAdjustment).toBe(0.05);
    expect(result.costUsdc).toBeGreaterThan(0);
    expect(hcs.pnl).toHaveLength(1);
    expect(hcs.pnl[0]!.category).toBe('inference');
    expect(hcs.pnl[0]!.counterparty).toBe('google-gemini-api');
  });
});
