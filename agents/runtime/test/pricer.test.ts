import { describe, expect, it } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import { hashCanonical, riskQuoteDomain, verifyRiskQuote, type DecisionLogEntry, type AgentGenome } from '@darwinpool/shared';
import { RiskPricingEngine, adjustQuotePriceUsdc } from '../src/pricer.js';
import type { PricingInputs } from '../src/pricer.js';
import type { InferenceAssessment, X402BuyResult } from '../src/x402Buyer.js';

const GENOME: AgentGenome = {
  id: 'test-01',
  name: 'test-01.fleet.darwinpool.eth',
  generation: 0,
  parentId: null,
  model: 'gemini-2.5-flash-lite',
  llmCallCadence: 2,
  quotePriceUsdc: 0.001,
  riskAppetite: 0.5,
  featureWeights: { volatility: 0.25, orderFlowImbalance: 0.25, newsSentiment: 0.25, liquidityDepth: 0.25 },
  hedgingPolicy: { toxicityTrigger: 0.5, maxHedgeFraction: 0.5, perTradeCapUsdc: 30, perEpochCapUsdc: 200, humanApprovalThresholdUsdc: 20 },
  spendingPolicy: { maxInferenceCostPerQuoteUsdc: 0.004, minMarginTarget: 0.25, priceAdjustmentStep: 0.0001 },
};

const CHAIN_ID = 296;
const HOOK = '0x0000000000000000000000000000000000000abc' as const;

function makeHcs() {
  const decisions: DecisionLogEntry[] = [];
  return {
    decisions,
    publishDecisionEntry: async (entry: DecisionLogEntry) => {
      decisions.push(entry);
      return { txId: `tx-${decisions.length}` };
    },
    publishPnlEntry: async () => ({ txId: 'tx-pnl' }),
  };
}

function inputs(overrides: Partial<PricingInputs> = {}): PricingInputs {
  return {
    poolId: '0x' + '11'.repeat(32),
    side: 'buy',
    size: 1000,
    oracle: { prices: { 'ETH/USD': { symbol: 'ETH/USD', price: 3000, confidence: 0.01, publishTime: 1 } }, fetchedAt: 1 },
    poolState: {
      uniswap: { sqrtPriceX96: 1n, tick: 0, lpFee: 3000, liquidity: 10n ** 24n },
      saucerswap: { probeAmountIn: 1000n, probeAmountOut: 990n, slippageBps: 100, flowImbalance: 0.2, swapCount: 5 },
    },
    news: { sentiment: -0.3, urgency: 0.2, itemCount: 4 },
    volatility1h: 0.02,
    ...overrides,
  };
}

function makeBuyer(assessment: InferenceAssessment, calls: { count: number }) {
  return {
    buyInference: async (): Promise<X402BuyResult<InferenceAssessment>> => {
      calls.count += 1;
      return { data: assessment, costUsdc: 0.0001, txId: 'tx-inference', counterparty: 'seller', chain: 'hedera-testnet', provider: 'x402' };
    },
  } as unknown as ConstructorParameters<typeof RiskPricingEngine>[0]['x402Buyer'];
}

describe('RiskPricingEngine', () => {
  it('produces a verifiable EIP-712 quote and logs the decision to HCS', async () => {
    const hcs = makeHcs();
    const account = privateKeyToAccount('0x' + '11'.repeat(32));
    const engine = new RiskPricingEngine({
      genome: GENOME,
      signer: account,
      domain: riskQuoteDomain(CHAIN_ID, HOOK),
      hcs,
      now: () => 1_700_000_000_000,
    });

    const result = await engine.priceQuote(inputs());
    expect(result.response.agent).toBe(GENOME.name);
    expect(result.response.recommendedFeePips).toBeGreaterThanOrEqual(500);
    expect(result.response.recommendedFeePips).toBeLessThanOrEqual(10_000);
    expect(result.response.toxicity).toBeGreaterThanOrEqual(0);
    expect(result.response.toxicity).toBeLessThanOrEqual(1);
    expect(result.response.validUntil).toBe(1_700_000_060);

    const ok = await verifyRiskQuote(result.quote, result.response.signature, account.address, riskQuoteDomain(CHAIN_ID, HOOK));
    expect(ok).toBe(true);

    expect(hcs.decisions).toHaveLength(1);
    expect(hcs.decisions[0]!.action).toBe('price_quote');
    expect(hcs.decisions[0]!.guardrailStatus).toBe('allowed');
    expect(result.quote.reasoningHash).toBe(hashCanonical(hcs.decisions[0]!));
  });

  it('calls the LLM on the genome cadence and reuses the judgement in between', async () => {
    const hcs = makeHcs();
    const account = privateKeyToAccount('0x' + '22'.repeat(32));
    const calls = { count: 0 };
    const engine = new RiskPricingEngine({
      genome: GENOME,
      signer: account,
      domain: riskQuoteDomain(CHAIN_ID, HOOK),
      hcs,
      x402Buyer: makeBuyer({ toxicityAdjustment: 0.02, feeAdjustmentPips: 100, confidence: 0.9, rationale: 'toxic' }, calls),
      now: () => 1_700_000_000_000,
    });

    const first = await engine.priceQuote(inputs());
    const second = await engine.priceQuote(inputs());
    const third = await engine.priceQuote(inputs());

    expect(first.llmInvoked).toBe(true);
    expect(second.llmInvoked).toBe(false);
    expect(third.llmInvoked).toBe(true);
    expect(calls.count).toBe(2);
  });

  it('adjusts the quote price towards the spending policy margin target', () => {
    const low = adjustQuotePriceUsdc({ currentPriceUsdc: 0.001, netMargin: 0, spendingPolicy: GENOME.spendingPolicy });
    expect(low).toBeGreaterThan(0.001);
    const high = adjustQuotePriceUsdc({ currentPriceUsdc: 0.001, netMargin: 1, spendingPolicy: GENOME.spendingPolicy });
    expect(high).toBeLessThan(0.001);
    const clamped = adjustQuotePriceUsdc({ currentPriceUsdc: 0.001, netMargin: 0, spendingPolicy: GENOME.spendingPolicy, maxPriceUsdc: 0.0011 });
    expect(clamped).toBeLessThanOrEqual(0.0011);
  });
});
