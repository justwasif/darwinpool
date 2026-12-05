import {
  DecisionLogEntrySchema,
  EvolutionEntrySchema,
  PnlLedgerEntrySchema,
  ReputationEntrySchema,
  type DecisionLogEntry,
  type EvolutionEntry,
  type PnlLedgerEntry,
  type ReputationEntry,
} from '@darwinpool/shared';
import { decodeEventLog, parseAbiItem, toEventSelector, type AbiItem } from 'viem';

export type FetchLike = (input: string, init?: { headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

export interface FleetTopics {
  pnl: string | undefined;
  decisions: string | undefined;
  reputation: string | undefined;
  evolution: string | undefined;
}

export interface HcsMirrorIngestorOptions {
  store: import('./db.js').IndexerStore;
  mirrorUrl: string;
  topics: FleetTopics;
  fetchImpl?: FetchLike;
  pageLimit?: number;
}

interface MirrorMessage {
  sequence_number?: number;
  message?: string;
  message_base64?: string;
}

function decodeBase64(value: string): string {
  return Buffer.from(value, 'base64').toString('utf8');
}

function toPnlRow(topicId: string, seq: number, entry: PnlLedgerEntry) {
  return {
    id: `${topicId}:${seq}`,
    topicId,
    sequenceNumber: seq,
    agent: entry.agent,
    kind: entry.kind,
    category: entry.category,
    amount: entry.amount,
    asset: entry.asset,
    counterparty: entry.counterparty,
    txId: entry.txId,
    chain: entry.chain,
    trafficSource: entry.trafficSource,
    epochId: entry.epochId ?? null,
    ts: entry.ts,
  };
}

export class HcsMirrorIngestor {
  private readonly store: import('./db.js').IndexerStore;
  private readonly mirrorUrl: string;
  private readonly topics: FleetTopics;
  private readonly fetchImpl: FetchLike;
  private readonly pageLimit: number;

  constructor(options: HcsMirrorIngestorOptions) {
    this.store = options.store;
    this.mirrorUrl = options.mirrorUrl.replace(/\/$/, '');
    this.topics = options.topics;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.pageLimit = options.pageLimit ?? 100;
  }

  async runOnce(): Promise<number> {
    let ingested = 0;
    ingested += await this.pollTopic('pnl', this.topics.pnl);
    ingested += await this.pollTopic('decisions', this.topics.decisions);
    ingested += await this.pollTopic('reputation', this.topics.reputation);
    ingested += await this.pollTopic('evolution', this.topics.evolution);
    return ingested;
  }

  private cursorKey(topicId: string): string {
    return `hcs:${topicId}`;
  }

  private async pollTopic(kind: keyof FleetTopics, topicId: string | undefined): Promise<number> {
    if (!topicId) return 0;
    const key = this.cursorKey(topicId);
    const cursor = await this.store.getCursor(key);
    const url = `${this.mirrorUrl}/api/v1/topics/${encodeURIComponent(topicId)}/messages?limit=${this.pageLimit}`
      + (cursor ? `&sequencenumber=gt:${cursor}` : '');
    const res = await this.fetchImpl(url, { headers: { accept: 'application/json' } });
    if (!res.ok) throw new Error(`Hedera mirror node returned ${res.status} for topic ${topicId}`);
    const body = (await res.json()) as { messages?: MirrorMessage[] };
    const messages = Array.isArray(body.messages) ? body.messages : [];
    let ingested = 0;
    let maxSeq = cursor ? Number(cursor) : 0;
    for (const message of messages) {
      const seq = Number(message.sequence_number ?? 0);
      if (!Number.isFinite(seq) || seq <= 0) continue;
      const encoded = message.message_base64 ?? message.message;
      if (!encoded) continue;
      let decoded: unknown;
      try {
        decoded = JSON.parse(decodeBase64(encoded));
      } catch {
        continue;
      }
      const ok = await this.applyEntry(kind, topicId, seq, decoded);
      if (ok) ingested += 1;
      if (seq > maxSeq) maxSeq = seq;
    }
    if (maxSeq > 0) await this.store.setCursor(key, String(maxSeq));
    return ingested;
  }

  private async applyEntry(kind: keyof FleetTopics, topicId: string, seq: number, decoded: unknown): Promise<boolean> {
    if (kind === 'pnl') {
      const parsed = PnlLedgerEntrySchema.safeParse(decoded);
      if (!parsed.success) return false;
      return this.store.upsertPnlEvent(toPnlRow(topicId, seq, parsed.data));
    }
    if (kind === 'decisions') {
      const parsed = DecisionLogEntrySchema.safeParse(decoded);
      if (!parsed.success) return false;
      const e: DecisionLogEntry = parsed.data;
      return this.store.upsertDecision({
        id: `${topicId}:${seq}`,
        topicId,
        sequenceNumber: seq,
        agent: e.agent,
        inputsHash: e.inputsHash,
        model: e.model,
        promptHash: e.promptHash,
        outputJson: e.output,
        action: e.action,
        guardrailStatus: e.guardrailStatus,
        guardrailReason: e.guardrailReason ?? null,
        txId: e.txId ?? null,
        ts: e.ts,
      });
    }
    if (kind === 'reputation') {
      const parsed = ReputationEntrySchema.safeParse(decoded);
      if (!parsed.success) return false;
      const e: ReputationEntry = parsed.data;
      return this.store.upsertReputation({
        id: `${topicId}:${seq}`,
        topicId,
        sequenceNumber: seq,
        agent: e.agent,
        counterparty: e.counterparty,
        score: e.score,
        comment: e.comment ?? null,
        quoteTxId: e.quoteTxId ?? null,
        reasoningHash: e.reasoningHash ?? null,
        ts: e.ts,
      });
    }
    const parsed = EvolutionEntrySchema.safeParse(decoded);
    if (!parsed.success) return false;
    const e: EvolutionEntry = parsed.data;
    return this.store.upsertEvolution({
      id: `${topicId}:${seq}`,
      topicId,
      sequenceNumber: seq,
      epochId: e.epochId,
      step: e.step,
      action: e.action,
      agent: e.agent ?? null,
      parent: e.parent ?? null,
      child: e.child ?? null,
      genomeDiffJson: e.genomeDiff ?? null,
      txIdsJson: e.txIds,
      ts: e.ts,
    });
  }
}

export const DARWIN_FEE_HOOK_EVENTS = {
  QuoteApplied: parseAbiItem('event QuoteApplied(bytes32 indexed agentNode, bytes32 indexed poolId, uint24 feePips, uint256 toxicityBps)'),
  QuoteRejected: parseAbiItem('event QuoteRejected(address indexed signer, uint8 reason)'),
  RebateAccrued: parseAbiItem('event RebateAccrued(bytes32 indexed agentNode, address indexed recipient, address indexed currency, uint256 amount)'),
  RebateClaimed: parseAbiItem('event RebateClaimed(address indexed recipient, address indexed currency, uint256 amount)'),
} as const;

export const FLEET_CONTROLLER_EVENTS = {
  AgentRegistered: parseAbiItem('event AgentRegistered(bytes32 indexed agentNode, address indexed signer, bytes32 indexed parentNode, uint64 generation, address rebateRecipient)'),
  AgentPruned: parseAbiItem('event AgentPruned(bytes32 indexed agentNode, address indexed signer, bytes32 ensTxHash)'),
} as const;

export const SPECIATION_LAUNCHER_EVENTS = {
  SpeciationLaunched: parseAbiItem('event SpeciationLaunched(bytes32 indexed parentNode, bytes32 indexed childNode, address shareToken, address auction)'),
  SpeciationFinalized: parseAbiItem('event SpeciationFinalized(bytes32 indexed childNode, bytes32 indexed poolId, uint256 clearingPrice, uint256 capitalSent, uint256 lpCurrencySeeded, uint256 lpTokenSeeded)'),
} as const;

export const ENS_EAC_EVENTS = {
  EACRolesChanged: parseAbiItem('event EACRolesChanged(uint256 indexed resource, address indexed account, uint256 oldRoleBitmap, uint256 newRoleBitmap)'),
} as const;

export const REJECTION_REASONS = ['Malformed', 'InvalidSignature', 'Expired', 'WrongPool', 'Ineligible', 'Pruned'] as const;

export interface EvmLogLike {
  address: string;
  blockNumber: bigint;
  transactionHash: string;
  logIndex: number;
  data: `0x${string}`;
  topics: readonly `0x${string}`[];
}

export interface EvmPublicClient {
  getLogs(params: {
    address: string;
    event: AbiItem;
    fromBlock: bigint;
    toBlock: bigint;
  }): Promise<EvmLogLike[]>;
  getBlockNumber?: () => Promise<bigint>;
}

export interface EvmAddresses {
  feeHook?: string | undefined;
  fleetController?: string | undefined;
  speciationLauncher?: string | undefined;
  ensRegistry?: string | undefined;
}

export interface EvmEventIngestorOptions {
  store: import('./db.js').IndexerStore;
  publicClient: EvmPublicClient;
  addresses: EvmAddresses;
  chainId: number;
  startBlock?: bigint;
  blockRange?: bigint;
}

interface EvmTarget {
  key: string;
  address: string | undefined;
  event: AbiItem;
  name: string;
}

export class EvmEventIngestor {
  private readonly store: import('./db.js').IndexerStore;
  private readonly publicClient: EvmPublicClient;
  private readonly addresses: EvmAddresses;
  private readonly chainId: number;
  private readonly startBlock: bigint;
  private readonly blockRange: bigint;

  constructor(options: EvmEventIngestorOptions) {
    this.store = options.store;
    this.publicClient = options.publicClient;
    this.addresses = options.addresses;
    this.chainId = options.chainId;
    this.startBlock = options.startBlock ?? 0n;
    this.blockRange = options.blockRange ?? 2000n;
  }

  private cursorKey(): string {
    return `evm:${this.chainId}`;
  }

  private targets(): EvmTarget[] {
    const t: EvmTarget[] = [];
    const push = (key: string, address: string | undefined, events: Record<string, AbiItem>): void => {
      if (!address) return;
      for (const [name, event] of Object.entries(events)) t.push({ key, address, event, name });
    };
    push('feeHook', this.addresses.feeHook, DARWIN_FEE_HOOK_EVENTS);
    push('fleetController', this.addresses.fleetController, FLEET_CONTROLLER_EVENTS);
    push('speciationLauncher', this.addresses.speciationLauncher, SPECIATION_LAUNCHER_EVENTS);
    push('ensRegistry', this.addresses.ensRegistry, ENS_EAC_EVENTS);
    return t;
  }

  async runOnce(): Promise<number> {
    const cursor = await this.store.getCursor(this.cursorKey());
    const fromBlock = cursor ? BigInt(cursor) : this.startBlock;
    let toBlock = fromBlock + this.blockRange;
    const hasHead = typeof this.publicClient.getBlockNumber === 'function';
    if (hasHead) {
      const head = await (this.publicClient.getBlockNumber as () => Promise<bigint>)();
      if (fromBlock > head) return 0;
      if (toBlock > head) toBlock = head;
    }
    let ingested = 0;
    for (const target of this.targets()) {
      const logs = await this.publicClient.getLogs({
        address: target.address as string,
        event: target.event,
        fromBlock,
        toBlock,
      });
      for (const log of logs) {
        const ok = await this.applyLog(target, log);
        if (ok) ingested += 1;
      }
    }
    await this.store.setCursor(this.cursorKey(), (hasHead ? toBlock + 1n : toBlock).toString());
    return ingested;
  }

  private decodeArgs(event: AbiItem, log: EvmLogLike): Record<string, unknown> {
    let topics = log.topics;
    const selector = toEventSelector(event as never);
    if (topics.length === 0 || topics[0] !== selector) {
      topics = [selector, ...topics] as readonly `0x${string}`[];
    }
    const decoded = decodeEventLog({ abi: [event] as never, data: log.data, topics: topics as never });
    return (decoded.args ?? {}) as Record<string, unknown>;
  }

  private async applyLog(target: EvmTarget, log: EvmLogLike): Promise<boolean> {
    const args = this.decodeArgs(target.event, log);
    const ts = Date.now();
    const base = {
      id: `${log.transactionHash}:${log.logIndex}`,
      chainId: this.chainId,
      blockNumber: Number(log.blockNumber),
      txHash: log.transactionHash,
      logIndex: log.logIndex,
      eventName: target.name,
      ts,
    };
    if (target.key === 'feeHook') {
      if (target.name === 'QuoteApplied') {
        await this.store.upsertHookEvent({
          ...base,
          agentNode: String(args.agentNode ?? ''),
          poolId: String(args.poolId ?? ''),
          feePips: args.feePips == null ? null : Number(args.feePips),
          toxicityBps: args.toxicityBps == null ? null : String(args.toxicityBps),
          signer: null,
          reason: null,
          recipient: null,
          currency: null,
          amount: null,
        });
        return true;
      }
      if (target.name === 'QuoteRejected') {
        const raw = Number(args.reason ?? 0);
        await this.store.upsertHookEvent({
          ...base,
          agentNode: null,
          poolId: null,
          feePips: null,
          toxicityBps: null,
          signer: args.signer == null ? null : String(args.signer),
          reason: REJECTION_REASONS[raw] ?? `Unknown(${raw})`,
          recipient: null,
          currency: null,
          amount: null,
        });
        return true;
      }
      if (target.name === 'RebateAccrued') {
        await this.store.upsertHookEvent({
          ...base,
          agentNode: String(args.agentNode ?? ''),
          poolId: null,
          feePips: null,
          toxicityBps: null,
          signer: null,
          reason: null,
          recipient: args.recipient == null ? null : String(args.recipient),
          currency: args.currency == null ? null : String(args.currency),
          amount: args.amount == null ? null : String(args.amount),
        });
        return true;
      }
      await this.store.upsertHookEvent({
        ...base,
        agentNode: null,
        poolId: null,
        feePips: null,
        toxicityBps: null,
        signer: null,
        reason: null,
        recipient: args.recipient == null ? null : String(args.recipient),
        currency: args.currency == null ? null : String(args.currency),
        amount: args.amount == null ? null : String(args.amount),
      });
      return true;
    }
    if (target.key === 'fleetController') {
      const agentNode = String(args.agentNode ?? '');
      if (target.name === 'AgentRegistered') {
        await this.store.upsertHookEvent({
          ...base,
          agentNode,
          poolId: null,
          feePips: null,
          toxicityBps: null,
          signer: args.signer == null ? null : String(args.signer),
          reason: null,
          recipient: args.rebateRecipient == null ? null : String(args.rebateRecipient),
          currency: null,
          amount: args.generation == null ? null : String(args.generation),
        });
        return true;
      }
      await this.store.upsertHookEvent({
        ...base,
        agentNode,
        poolId: null,
        feePips: null,
        toxicityBps: null,
        signer: args.signer == null ? null : String(args.signer),
        reason: 'Pruned',
        recipient: null,
        currency: null,
        amount: null,
      });
      return true;
    }
    if (target.key === 'speciationLauncher') {
      if (target.name === 'SpeciationLaunched') {
        await this.store.upsertCcaAuction({
          childNode: String(args.childNode ?? ''),
          childEnsName: null,
          shareToken: args.shareToken == null ? null : String(args.shareToken),
          auctionAddress: args.auction == null ? null : String(args.auction),
          currency: null,
          clearingPrice: null,
          currencyRaised: null,
          isGraduated: false,
          finalized: false,
          poolId: null,
          updatedAt: ts,
        });
        return true;
      }
      const childNode = String(args.childNode ?? '');
      const existing = (await this.store.listCcaAuctions()).find((a) => a.childNode === childNode);
      await this.store.upsertCcaAuction({
        childNode,
        childEnsName: existing?.childEnsName ?? null,
        shareToken: existing?.shareToken ?? null,
        auctionAddress: existing?.auctionAddress ?? null,
        currency: existing?.currency ?? null,
        clearingPrice: args.clearingPrice == null ? null : String(args.clearingPrice),
        currencyRaised: args.capitalSent == null ? null : String(args.capitalSent),
        isGraduated: true,
        finalized: true,
        poolId: args.poolId == null ? null : String(args.poolId),
        updatedAt: ts,
      });
      return true;
    }
    await this.store.upsertHookEvent({
      ...base,
      agentNode: null,
      poolId: null,
      feePips: null,
      toxicityBps: null,
      signer: args.account == null ? null : String(args.account),
      reason: 'EACRolesChanged',
      recipient: null,
      currency: null,
      amount: args.newRoleBitmap == null ? null : String(args.newRoleBitmap),
    });
    return true;
  }
}

export interface IndexerPollerOptions {
  hcs?: HcsMirrorIngestor | undefined;
  evm?: EvmEventIngestor | undefined;
  intervalMs?: number;
  logger?: { info: (msg: string) => void; error: (msg: string, err?: unknown) => void };
}

export class IndexerPoller {
  private readonly hcs: HcsMirrorIngestor | undefined;
  private readonly evm: EvmEventIngestor | undefined;
  private readonly intervalMs: number;
  private readonly logger: NonNullable<IndexerPollerOptions['logger']>;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(options: IndexerPollerOptions) {
    this.hcs = options.hcs;
    this.evm = options.evm;
    this.intervalMs = options.intervalMs ?? 15_000;
    this.logger = options.logger ?? { info: () => {}, error: () => {} };
  }

  async runOnce(): Promise<{ hcs: number; evm: number }> {
    const hcs = this.hcs ? await this.hcs.runOnce() : 0;
    const evm = this.evm ? await this.evm.runOnce() : 0;
    return { hcs, evm };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    const tick = (): void => {
      void this.runOnce()
        .then((counts) => {
          if (counts.hcs > 0 || counts.evm > 0) this.logger.info(`indexed hcs=${counts.hcs} evm=${counts.evm}`);
        })
        .catch((err: unknown) => {
          this.logger.error('indexer poll failed', err);
        });
    };
    tick();
    this.timer = setInterval(tick, this.intervalMs);
    if (typeof this.timer.unref === 'function') this.timer.unref();
  }

  stop(): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
