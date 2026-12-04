import type { AgentGenome } from '@darwinpool/shared';
import { HcsLedgerClient } from '@darwinpool/hedera';
import type { FleetTopics } from '@darwinpool/hedera';
import type { Address, Hex, LocalAccount } from 'viem';
import { AgentKeystore } from './keystore.js';
import { NewsFeedClient, PoolStateFeed, PythOracleFeed, type OracleSnapshot, type PoolSnapshot } from './feeds.js';
import { X402Buyer, type X402PayerAdapter, type X402BuyResult } from './x402Buyer.js';
import { RiskPricingEngine, type PriceQuoteResult, type PricingInputs } from './pricer.js';
import { GuardrailEngine, type GuardrailEvaluationResult } from './guardrails.js';
import { SaucerSwapV2Hedger, type ConditionalOrderInput, type TriggerEvaluationSummary } from './hedger.js';
import type { RiskQuoteDomain } from '@darwinpool/shared';

export interface AgentRuntimeOptions {
  genome: AgentGenome;
  hcs: HcsLedgerClient;
  domain: RiskQuoteDomain;
  payer: X402PayerAdapter;
  chainId?: number | undefined;
  chain: string;
  keystore: AgentKeystore;
  hederaNetwork?: 'testnet' | 'mainnet' | undefined;
  hedgerRecipient: Address;
  executor: import('./hedger.js').SaucerSwapRouterExecutor;
  oracleFeed: PythOracleFeed;
  poolStateFeed: PoolStateFeed;
  newsFeed: NewsFeedClient;
  x402Options?: {
    inferenceUrl?: string | undefined;
    dataUrl?: string | undefined;
    geminiApiKey?: string | undefined;
    builderAddresses?: readonly string[];
  } | undefined;
  humanApprovalSignerAddress?: Address | undefined;
  epochId?: string | undefined;
  trafficSource?: 'external' | 'test';
  now?: (() => number) | undefined;
}

export interface AgentRuntimeSnapshot {
  agent: string;
  epochId: string;
  epochSpentUsdc: number;
  quotePriceUsdc: number;
  pendingGuardrailActions: number;
  openHedgeOrders: number;
}

export class AgentRuntime {
  readonly genome: AgentGenome;
  readonly evmAccount: LocalAccount;
  readonly x402Buyer: X402Buyer;
  readonly pricer: RiskPricingEngine;
  readonly guardrails: GuardrailEngine;
  readonly hedger: SaucerSwapV2Hedger;
  readonly oracleFeed: PythOracleFeed;
  readonly poolStateFeed: PoolStateFeed;
  readonly newsFeed: NewsFeedClient;
  readonly agentId: string;
  readonly chain: string;
  private readonly epochId: string;

  constructor(private readonly options: AgentRuntimeOptions) {
    this.genome = options.genome;
    this.agentId = options.genome.id;
    this.chain = options.chain;
    this.epochId = options.epochId ?? 'epoch-0';

    const material = options.keystore.toSigningMaterial(this.genome.id);
    this.evmAccount = material.evmAccount;
    if (material.record.ensName !== this.genome.name) {
      throw new Error(`Keystore ENS name ${material.record.ensName} does not match genome name ${this.genome.name}`);
    }

    this.x402Buyer = new X402Buyer({
      agent: this.genome.name,
      payer: options.payer,
      hcs: options.hcs,
      inferenceUrl: options.x402Options?.inferenceUrl,
      dataUrl: options.x402Options?.dataUrl,
      geminiApiKey: options.x402Options?.geminiApiKey,
      builderAddresses: options.x402Options?.builderAddresses,
      trafficSource: options.trafficSource,
      epochId: this.epochId,
      now: options.now,
    });

    this.pricer = new RiskPricingEngine({
      genome: this.genome,
      signer: this.evmAccount,
      domain: options.domain,
      hcs: options.hcs,
      x402Buyer: this.x402Buyer,
      ttlSeconds: 60,
      now: options.now,
    });

    this.guardrails = new GuardrailEngine({
      agent: this.genome.name,
      policy: this.genome.hedgingPolicy,
      hcs: options.hcs,
      humanApprovalSignerAddress: options.humanApprovalSignerAddress,
      epochId: this.epochId,
      model: this.genome.model,
      now: options.now,
    });

    this.hedger = new SaucerSwapV2Hedger({
      agent: this.genome.name,
      network: options.hederaNetwork,
      recipient: options.hedgerRecipient,
      guardrails: this.guardrails,
      executor: options.executor,
      hcs: options.hcs,
      model: this.genome.model,
      epochId: this.epochId,
      trafficSource: options.trafficSource,
      now: options.now,
    });

    this.oracleFeed = options.oracleFeed;
    this.poolStateFeed = options.poolStateFeed;
    this.newsFeed = options.newsFeed;
  }

  get evmAddress(): Address {
    return this.evmAccount.address;
  }

  async priceQuote(params: { poolId: Hex; side: 'buy' | 'sell'; size: number; volatility1h?: number }): Promise<PriceQuoteResult> {
    const oracle: OracleSnapshot = await this.oracleFeed.snapshot();
    const poolState: PoolSnapshot = await this.poolStateFeed.snapshot();
    const news = await this.newsFeed.snapshot();

    let paidData: X402BuyResult | undefined;
    try {
      paidData = await this.x402Buyer.buyDataFeed(this.genome.spendingPolicy.maxInferenceCostPerQuoteUsdc, {
        pool: params.poolId,
      });
    } catch {
      // Paid data is best-effort per tick; the pricer falls back to on-chain inputs alone.
    }

    const inputs: PricingInputs = {
      poolId: params.poolId,
      side: params.side,
      size: params.size,
      oracle,
      poolState,
      news,
      volatility1h: params.volatility1h ?? estimateVolatility(oracle),
      paidDataSignal: interpretPaidData(paidData),
    };
    return this.pricer.priceQuote(inputs);
  }

  async placeHedgeOrder(params: {
    order: Omit<ConditionalOrderInput, 'notionalUsdc' | 'id'>;
    positionNotionalUsdc: number;
    spotPrice?: number;
  }): Promise<{ orderId: string; hcsTxId: string; guardrailStatus: string }> {
    const notionalUsdc = defaultHedgeNotional(this.genome, params.spotPrice ?? 0, params.positionNotionalUsdc);
    const { order, hcsTxId } = await this.hedger.placeOrder({ ...params.order, notionalUsdc });
    return {
      orderId: order.id,
      hcsTxId,
      guardrailStatus: order.status,
    };
  }

  async evaluateHedgeTriggers(market: { markPrice: number; toxicity: number }): Promise<TriggerEvaluationSummary> {
    return this.hedger.evaluateTriggers(market);
  }

  async approveGuardrailAction(actionId: string, approverSignature: Hex): Promise<GuardrailEvaluationResult> {
    return this.guardrails.approveAction(actionId, approverSignature);
  }

  snapshot(): AgentRuntimeSnapshot {
    return {
      agent: this.genome.name,
      epochId: this.epochId,
      epochSpentUsdc: this.guardrails.getEpochSpentUsdc(),
      quotePriceUsdc: this.pricer.getQuotePriceUsdc(),
      pendingGuardrailActions: this.guardrails.listPendingActions().length,
      openHedgeOrders: this.hedger.listOrders().filter((o) => o.status === 'open' || o.status === 'pending_approval').length,
    };
  }
}

function estimateVolatility(oracle: OracleSnapshot): number {
  const values = Object.values(oracle.prices);
  if (values.length === 0) return 0.01;
  const avgConfidence = values.reduce((sum, p) => sum + p.confidence / p.price, 0) / values.length;
  return Number(Math.min(0.2, Math.max(0.001, avgConfidence * 3)).toFixed(6));
}

interface PaidDataPayload {
  volatilityBoost?: number;
  liquidationRiskScore?: number;
}

function interpretPaidData(paidData: X402BuyResult | undefined): { volatilityBoost?: number; liquidationRiskScore?: number } {
  if (!paidData) return {};
  const raw = paidData.data as Partial<PaidDataPayload> | null;
  if (typeof raw !== 'object' || raw === null) return {};
  const out: { volatilityBoost?: number; liquidationRiskScore?: number } = {};
  if (typeof raw.volatilityBoost === 'number') out.volatilityBoost = raw.volatilityBoost;
  if (typeof raw.liquidationRiskScore === 'number') out.liquidationRiskScore = raw.liquidationRiskScore;
  return out;
}

function defaultHedgeNotional(genome: AgentGenome, spotPrice: number, positionNotionalUsdc: number): number {
  const capped = Math.min(positionNotionalUsdc * genome.hedgingPolicy.maxHedgeFraction, genome.hedgingPolicy.perTradeCapUsdc);
  return Number(Math.max(1, capped * (spotPrice > 0 ? 1 : 0.5)).toFixed(2));
}
