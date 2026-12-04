import { HcsLedgerClient, type FleetTopics } from '@darwinpool/hedera';
import { hashCanonical, type DecisionLogEntry, type PnlLedgerEntry } from '@darwinpool/shared';
import type { HcsRuntimeLogger } from './x402Buyer.js';

export interface RuntimeHcsOptions {
  client: HcsLedgerClient;
  topics: Partial<FleetTopics>;
  agent: string;
  chain: string;
  trafficSource?: 'external' | 'test';
  epochId?: string | undefined;
}

/**
 * Thin runtime-side wrapper over the fleet HCS topics. It owns the invariants the
 * runtime depends on: every cost entry names the counterparty it paid, and every
 * decision entry carries a hash of its inputs so the reasoning can be replayed.
 */
export class RuntimeHcsLogger implements HcsRuntimeLogger {
  private readonly trafficSource: 'external' | 'test';

  constructor(private readonly options: RuntimeHcsOptions) {
    this.trafficSource = options.trafficSource ?? 'external';
  }

  get topics(): Partial<FleetTopics> {
    return this.options.topics;
  }

  async publishPnlEntry(entry: PnlLedgerEntry): Promise<{ txId: string; sequenceNumber?: string | undefined }> {
    return this.options.client.publishPnlEntry(entry);
  }

  async publishDecisionEntry(entry: DecisionLogEntry): Promise<{ txId: string; sequenceNumber?: string | undefined }> {
    return this.options.client.publishDecisionEntry(entry);
  }

  buildPnlEntry(params: {
    kind: PnlLedgerEntry['kind'];
    category: PnlLedgerEntry['category'];
    amount: number;
    counterparty: string;
    txId: string;
    ts: number;
    asset?: string;
    chain?: string;
  }): PnlLedgerEntry {
    return {
      version: 1,
      agent: this.options.agent,
      kind: params.kind,
      category: params.category,
      amount: params.amount,
      asset: params.asset ?? 'USDC',
      counterparty: params.counterparty,
      txId: params.txId,
      chain: params.chain ?? this.options.chain,
      ts: params.ts,
      trafficSource: this.trafficSource,
      ...(this.options.epochId ? { epochId: this.options.epochId } : {}),
    };
  }

  buildDecisionEntry(params: {
    model: string;
    prompt: unknown;
    output: unknown;
    action: string;
    guardrailStatus: DecisionLogEntry['guardrailStatus'];
    ts: number;
    inputs?: unknown;
    guardrailReason?: string | undefined;
    txId?: string | undefined;
  }): DecisionLogEntry {
    return {
      version: 1,
      agent: this.options.agent,
      inputsHash: hashCanonical(params.inputs ?? params.output),
      model: params.model,
      promptHash: hashCanonical(params.prompt),
      output: params.output as DecisionLogEntry['output'],
      action: params.action,
      guardrailStatus: params.guardrailStatus,
      ...(params.guardrailReason ? { guardrailReason: params.guardrailReason } : {}),
      ...(params.txId ? { txId: params.txId } : {}),
      ts: params.ts,
    };
  }
}
