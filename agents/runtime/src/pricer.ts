import {
  clampFeePips,
  DEFAULT_FEE_PIPS,
  hashCanonical,
  QuoteResponseSchema,
  riskQuoteDomain,
  signRiskQuote,
  type AgentGenome,
  type DecisionLogEntry,
  type QuoteResponse,
  type RiskQuote,
  type RiskQuoteDomain,
} from '@darwinpool/shared';
import { namehash, type Address, type Hex, type LocalAccount } from 'viem';
import type { NewsSentiment, OracleSnapshot, PoolSnapshot } from './feeds.js';
import type { HcsDecisionLogger, InferenceAssessment, X402Buyer } from './x402Buyer.js';

export interface PricingInputs {
  poolId: Hex;
  side: 'buy' | 'sell';
  size: number;
  oracle: OracleSnapshot;
  poolState: PoolSnapshot;
  news: NewsSentiment;
  volatility1h: number;
  paidDataSignal?: { volatilityBoost?: number; liquidationRiskScore?: number } | undefined;
}

export interface PriceQuoteResult {
  response: QuoteResponse;
  quote: RiskQuote;
  decisionEntry: DecisionLogEntry;
  decisionHcsTxId: string;
  llmInvoked: boolean;
}

export function adjustQuotePriceUsdc(params: {
  currentPriceUsdc: number;
  netMargin: number;
  spendingPolicy: AgentGenome['spendingPolicy'];
  minPriceUsdc?: number;
  maxPriceUsdc?: number;
}): number {
  const minPrice = params.minPriceUsdc ?? 0.0002;
  const maxPrice = params.maxPriceUsdc ?? 0.05;
  const { minMarginTarget, priceAdjustmentStep } = params.spendingPolicy;
  let next = params.currentPriceUsdc;
  if (params.netMargin < minMarginTarget) {
    next += priceAdjustmentStep;
  } else if (params.netMargin > minMarginTarget * 1.5 && next - priceAdjustmentStep >= minPrice) {
    next -= priceAdjustmentStep * 0.5;
  }
  return Number(Math.min(maxPrice, Math.max(minPrice, next)).toFixed(6));
}

export interface RiskPricingEngineOptions {
  genome: AgentGenome;
  signer: LocalAccount;
  domain: RiskQuoteDomain;
  hcs: HcsDecisionLogger;
  x402Buyer?: X402Buyer | undefined;
  agentNode?: Hex | undefined;
  ttlSeconds?: number | undefined;
  now?: (() => number) | undefined;
}

export class RiskPricingEngine {
  private quoteCounter = 0;
  private currentQuotePriceUsdc: number;
  private lastAssessment: InferenceAssessment = {
    toxicityAdjustment: 0,
    feeAdjustmentPips: 0,
    confidence: 0.5,
    rationale: 'initial-baseline',
  };
  private readonly agentNode: Hex;
  private readonly ttlSeconds: number;
  private readonly now: () => number;

  constructor(private readonly options: RiskPricingEngineOptions) {
    this.currentQuotePriceUsdc = options.genome.quotePriceUsdc;
    this.agentNode = options.agentNode ?? namehash(options.genome.name);
    this.ttlSeconds = options.ttlSeconds ?? 60;
    this.now = options.now ?? Date.now;
  }

  static createDomain(chainId: number, hookAddress: Address): RiskQuoteDomain {
    return riskQuoteDomain(chainId, hookAddress);
  }

  getQuotePriceUsdc(): number {
    return this.currentQuotePriceUsdc;
  }

  updateQuotePriceForMargin(netMargin: number): number {
    this.currentQuotePriceUsdc = adjustQuotePriceUsdc({
      currentPriceUsdc: this.currentQuotePriceUsdc,
      netMargin,
      spendingPolicy: this.options.genome.spendingPolicy,
    });
    return this.currentQuotePriceUsdc;
  }

  async priceQuote(inputs: PricingInputs): Promise<PriceQuoteResult> {
    this.quoteCounter += 1;
    const { genome } = this.options;
    const w = genome.featureWeights;

    const flowImbalance = Math.abs(inputs.poolState.saucerswap?.flowImbalance ?? 0);
    const directionalPressure =
      inputs.side === 'buy'
        ? Math.max(0, inputs.poolState.saucerswap?.flowImbalance ?? 0)
        : Math.max(0, -(inputs.poolState.saucerswap?.flowImbalance ?? 0));

    const uniLiquidity = Number(inputs.poolState.uniswap?.liquidity ?? 0n);
    const liquidityStress = uniLiquidity > 0 ? Math.min(1, inputs.size / (uniLiquidity / 1e12 + inputs.size)) : 0.35;

    const newsStress = Math.min(1, Math.max(0, -inputs.news.sentiment) * 0.7 + inputs.news.urgency * 0.3);
    const volBoost = inputs.paidDataSignal?.volatilityBoost ?? 0;
    const effectiveVol = Math.max(0, inputs.volatility1h + volBoost);
    const volNormalized = Math.min(1, effectiveVol / 0.1);

    const weightSum = Math.max(1e-6, w.volatility + w.orderFlowImbalance + w.newsSentiment + w.liquidityDepth);
    const baseToxicity =
      (w.volatility * volNormalized +
        w.orderFlowImbalance * Math.min(1, (flowImbalance + directionalPressure) / 1.5) +
        w.newsSentiment * newsStress +
        w.liquidityDepth * liquidityStress) /
      weightSum;

    const shouldCallLlm = Boolean(this.options.x402Buyer) && (this.quoteCounter - 1) % genome.llmCallCadence === 0;
    const prompt = buildPricingPrompt(genome, inputs, baseToxicity);
    const promptHash = hashCanonical({ model: genome.model, prompt });

    let llmInvoked = false;
    if (shouldCallLlm && this.options.x402Buyer) {
      const inference = await this.options.x402Buyer.buyInference({
        model: genome.model,
        prompt,
        maxBudgetUsdc: genome.spendingPolicy.maxInferenceCostPerQuoteUsdc,
      });
      this.lastAssessment = inference.data;
      llmInvoked = true;
    }

    const riskAversionFactor = 1 + (1 - genome.riskAppetite) * 0.4;
    const rawToxicity = baseToxicity * riskAversionFactor + this.lastAssessment.toxicityAdjustment;
    const toxicity = Number(Math.min(1, Math.max(0, rawToxicity)).toFixed(6));
    const toxicityBps = BigInt(Math.round(toxicity * 10_000));

    const saucerSlip = inputs.poolState.saucerswap?.slippageBps ?? 5;
    const expectedSlippageBpsNum = Math.max(
      1,
      Math.round(saucerSlip + liquidityStress * 35 + effectiveVol * 400 + directionalPressure * 20),
    );
    const expectedSlippageBps = BigInt(expectedSlippageBpsNum);
    const volatility1hBps = BigInt(Math.round(effectiveVol * 10_000));

    const rawFee = Math.round(
      DEFAULT_FEE_PIPS * 0.5 +
        toxicity * 6500 +
        effectiveVol * 20_000 +
        (1 - genome.riskAppetite) * 1200 +
        this.lastAssessment.feeAdjustmentPips,
    );
    const recommendedFeePips = clampFeePips(Math.max(0, rawFee));

    const nowMs = this.now();
    const validUntilNum = Math.floor(nowMs / 1000) + this.ttlSeconds;
    const liquidationRiskScore = Number(
      Math.min(1, (inputs.paidDataSignal?.liquidationRiskScore ?? toxicity * 0.8 + effectiveVol * 2)).toFixed(4),
    );
    const liquidationRisk = {
      score: liquidationRiskScore,
      regime: liquidationRiskScore > 0.7 ? 'high' : liquidationRiskScore > 0.35 ? 'elevated' : 'normal',
      newsUrgency: Number(inputs.news.urgency.toFixed(4)),
    };

    const inputsHash = hashCanonical({
      poolId: inputs.poolId,
      side: inputs.side,
      size: inputs.size,
      oracle: inputs.oracle.prices,
      volatility1h: effectiveVol,
      flowImbalance,
      liquidityStress: Number(liquidityStress.toFixed(6)),
      news: inputs.news,
    });

    const decisionEntry: DecisionLogEntry = {
      version: 1,
      agent: genome.name,
      inputsHash,
      model: llmInvoked ? genome.model : `${genome.model}:cached`,
      promptHash,
      output: {
        toxicity,
        expectedSlippageBps: expectedSlippageBpsNum,
        volatility1h: Number(effectiveVol.toFixed(6)),
        recommendedFeePips,
        validUntil: validUntilNum,
        llmConfidence: this.lastAssessment.confidence,
      },
      action: 'price_quote',
      guardrailStatus: 'allowed',
      ts: nowMs,
    };

    const reasoningHash = hashCanonical(decisionEntry);
    const hcsRes = await this.options.hcs.publishDecisionEntry(decisionEntry);

    const quote: RiskQuote = {
      agentNode: this.agentNode,
      poolId: inputs.poolId,
      toxicityBps,
      expectedSlippageBps,
      volatility1hBps,
      recommendedFeePips,
      validUntil: BigInt(validUntilNum),
      reasoningHash,
    };

    const signature = await signRiskQuote(quote, this.options.signer, this.options.domain);
    const response = QuoteResponseSchema.parse({
      agent: genome.name,
      pool: inputs.poolId,
      toxicity,
      expectedSlippageBps: expectedSlippageBpsNum,
      volatility1h: Number(effectiveVol.toFixed(6)),
      liquidationRisk,
      recommendedFeePips,
      validUntil: validUntilNum,
      reasoningHash,
      signature,
    });

    return {
      response,
      quote,
      decisionEntry,
      decisionHcsTxId: hcsRes.txId,
      llmInvoked,
    };
  }
}

function buildPricingPrompt(genome: AgentGenome, inputs: PricingInputs, baseToxicity: number): string {
  const prices = Object.values(inputs.oracle.prices)
    .map((p) => `${p.symbol}:${p.price.toFixed(4)}`)
    .join(',');
  return JSON.stringify({
    task: 'DarwinPool LVR/toxicity risk adjustment',
    agent: genome.name,
    riskAppetite: genome.riskAppetite,
    side: inputs.side,
    size: inputs.size,
    prices,
    volatility1h: inputs.volatility1h,
    flowImbalance: inputs.poolState.saucerswap?.flowImbalance ?? 0,
    newsSentiment: inputs.news.sentiment,
    newsUrgency: inputs.news.urgency,
    baseToxicity: Number(baseToxicity.toFixed(4)),
    schema: '{toxicityAdjustment:number[-0.5,0.5],feeAdjustmentPips:int[-3000,5000],confidence:number[0,1],rationale:string}',
  });
}
