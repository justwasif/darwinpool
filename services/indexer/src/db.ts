import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export interface AgentRow {
  ensName: string;
  node: string | null;
  label: string | null;
  parentEnsName: string | null;
  generation: number;
  status: string;
  signerAddress: string | null;
  hederaAccountId: string | null;
  erc8004Id: string | null;
  hcs14Uaid: string | null;
  genomeJson: unknown;
  updatedAt: number;
}

export interface PnlEventRow {
  id: string;
  topicId: string;
  sequenceNumber: number;
  agent: string;
  kind: string;
  category: string;
  amount: number;
  asset: string;
  counterparty: string;
  txId: string;
  chain: string;
  trafficSource: string;
  epochId: string | null;
  ts: number;
}

export interface DecisionRow {
  id: string;
  topicId: string;
  sequenceNumber: number;
  agent: string;
  inputsHash: string;
  model: string;
  promptHash: string;
  outputJson: unknown;
  action: string;
  guardrailStatus: string;
  guardrailReason: string | null;
  txId: string | null;
  ts: number;
}

export interface ReputationRow {
  id: string;
  topicId: string;
  sequenceNumber: number;
  agent: string;
  counterparty: string;
  score: number;
  comment: string | null;
  quoteTxId: string | null;
  reasoningHash: string | null;
  ts: number;
}

export interface EvolutionRow {
  id: string;
  topicId: string;
  sequenceNumber: number;
  epochId: string;
  step: number;
  action: string;
  agent: string | null;
  parent: string | null;
  child: string | null;
  genomeDiffJson: unknown;
  txIdsJson: string[];
  ts: number;
}

export interface HookEventRow {
  id: string;
  chainId: number;
  blockNumber: number;
  txHash: string;
  logIndex: number;
  eventName: string;
  agentNode: string | null;
  poolId: string | null;
  signer: string | null;
  feePips: number | null;
  toxicityBps: string | null;
  reason: string | null;
  recipient: string | null;
  currency: string | null;
  amount: string | null;
  ts: number;
}

export interface CcaAuctionRow {
  childNode: string;
  childEnsName: string | null;
  shareToken: string | null;
  auctionAddress: string | null;
  currency: string | null;
  clearingPrice: string | null;
  currencyRaised: string | null;
  isGraduated: boolean;
  finalized: boolean;
  poolId: string | null;
  updatedAt: number;
}

export interface IndexerStore {
  upsertAgent(row: AgentRow): Promise<void>;
  getAgent(ensName: string): Promise<AgentRow | null>;
  listAgents(): Promise<AgentRow[]>;
  upsertPnlEvent(row: PnlEventRow): Promise<boolean>;
  listPnlEvents(filter: { agent?: string | undefined; epochId?: string | undefined }): Promise<PnlEventRow[]>;
  upsertDecision(row: DecisionRow): Promise<boolean>;
  listDecisions(filter: { agent?: string | undefined }): Promise<DecisionRow[]>;
  upsertReputation(row: ReputationRow): Promise<boolean>;
  listReputation(filter: { agent?: string | undefined }): Promise<ReputationRow[]>;
  upsertEvolution(row: EvolutionRow): Promise<boolean>;
  listEvolution(): Promise<EvolutionRow[]>;
  upsertHookEvent(row: HookEventRow): Promise<boolean>;
  listHookEvents(filter: { agentNode?: string | undefined }): Promise<HookEventRow[]>;
  upsertCcaAuction(row: CcaAuctionRow): Promise<void>;
  listCcaAuctions(): Promise<CcaAuctionRow[]>;
  getCursor(sourceKey: string): Promise<string | null>;
  setCursor(sourceKey: string, cursorValue: string): Promise<void>;
  init(): Promise<void>;
  close(): Promise<void>;
}

type Row = Record<string, unknown>;

function pickAgent(r: Row): AgentRow {
  return {
    ensName: String(r.ens_name),
    node: (r.node as string | null) ?? null,
    label: (r.label as string | null) ?? null,
    parentEnsName: (r.parent_ens_name as string | null) ?? null,
    generation: Number(r.generation),
    status: String(r.status),
    signerAddress: (r.signer_address as string | null) ?? null,
    hederaAccountId: (r.hedera_account_id as string | null) ?? null,
    erc8004Id: (r.erc8004_id as string | null) ?? null,
    hcs14Uaid: (r.hcs14_uaid as string | null) ?? null,
    genomeJson: r.genome_json ?? null,
    updatedAt: Number(r.updated_at),
  };
}

function pickPnl(r: Row): PnlEventRow {
  return {
    id: String(r.id),
    topicId: String(r.topic_id),
    sequenceNumber: Number(r.sequence_number),
    agent: String(r.agent),
    kind: String(r.kind),
    category: String(r.category),
    amount: Number(r.amount),
    asset: String(r.asset),
    counterparty: String(r.counterparty),
    txId: String(r.tx_id),
    chain: String(r.chain),
    trafficSource: String(r.traffic_source),
    epochId: (r.epoch_id as string | null) ?? null,
    ts: Number(r.ts),
  };
}

function pickDecision(r: Row): DecisionRow {
  return {
    id: String(r.id),
    topicId: String(r.topic_id),
    sequenceNumber: Number(r.sequence_number),
    agent: String(r.agent),
    inputsHash: String(r.inputs_hash),
    model: String(r.model),
    promptHash: String(r.prompt_hash),
    outputJson: r.output_json ?? null,
    action: String(r.action),
    guardrailStatus: String(r.guardrail_status),
    guardrailReason: (r.guardrail_reason as string | null) ?? null,
    txId: (r.tx_id as string | null) ?? null,
    ts: Number(r.ts),
  };
}

function pickReputation(r: Row): ReputationRow {
  return {
    id: String(r.id),
    topicId: String(r.topic_id),
    sequenceNumber: Number(r.sequence_number),
    agent: String(r.agent),
    counterparty: String(r.counterparty),
    score: Number(r.score),
    comment: (r.comment as string | null) ?? null,
    quoteTxId: (r.quote_tx_id as string | null) ?? null,
    reasoningHash: (r.reasoning_hash as string | null) ?? null,
    ts: Number(r.ts),
  };
}

function pickEvolution(r: Row): EvolutionRow {
  const txIds = r.tx_ids_json;
  return {
    id: String(r.id),
    topicId: String(r.topic_id),
    sequenceNumber: Number(r.sequence_number),
    epochId: String(r.epoch_id),
    step: Number(r.step),
    action: String(r.action),
    agent: (r.agent as string | null) ?? null,
    parent: (r.parent as string | null) ?? null,
    child: (r.child as string | null) ?? null,
    genomeDiffJson: r.genome_diff_json ?? null,
    txIdsJson: Array.isArray(txIds) ? txIds.map(String) : [],
    ts: Number(r.ts),
  };
}

function pickHookEvent(r: Row): HookEventRow {
  return {
    id: String(r.id),
    chainId: Number(r.chain_id),
    blockNumber: Number(r.block_number),
    txHash: String(r.tx_hash),
    logIndex: Number(r.log_index),
    eventName: String(r.event_name),
    agentNode: (r.agent_node as string | null) ?? null,
    poolId: (r.pool_id as string | null) ?? null,
    signer: (r.signer as string | null) ?? null,
    feePips: r.fee_pips == null ? null : Number(r.fee_pips),
    toxicityBps: r.toxicity_bps == null ? null : String(r.toxicity_bps),
    reason: (r.reason as string | null) ?? null,
    recipient: (r.recipient as string | null) ?? null,
    currency: (r.currency as string | null) ?? null,
    amount: r.amount == null ? null : String(r.amount),
    ts: Number(r.ts),
  };
}

function pickCca(r: Row): CcaAuctionRow {
  return {
    childNode: String(r.child_node),
    childEnsName: (r.child_ens_name as string | null) ?? null,
    shareToken: (r.share_token as string | null) ?? null,
    auctionAddress: (r.auction_address as string | null) ?? null,
    currency: (r.currency as string | null) ?? null,
    clearingPrice: r.clearing_price == null ? null : String(r.clearing_price),
    currencyRaised: r.currency_raised == null ? null : String(r.currency_raised),
    isGraduated: Boolean(r.is_graduated),
    finalized: Boolean(r.finalized),
    poolId: (r.pool_id as string | null) ?? null,
    updatedAt: Number(r.updated_at),
  };
}

const SCHEMA_SQL = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'schema.sql'), 'utf8');

export class PostgresIndexerStore implements IndexerStore {
  private readonly pool: pg.Pool;

  constructor(databaseUrl: string) {
    this.pool = new pg.Pool({ connectionString: databaseUrl });
  }

  async init(): Promise<void> {
    await this.pool.query(SCHEMA_SQL);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async upsertAgent(row: AgentRow): Promise<void> {
    await this.pool.query(
      `INSERT INTO darwinpool_agents (ens_name, node, label, parent_ens_name, generation, status, signer_address, hedera_account_id, erc8004_id, hcs14_uaid, genome_json, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (ens_name) DO UPDATE SET
         node = EXCLUDED.node, label = EXCLUDED.label, parent_ens_name = EXCLUDED.parent_ens_name,
         generation = EXCLUDED.generation, status = EXCLUDED.status, signer_address = EXCLUDED.signer_address,
         hedera_account_id = EXCLUDED.hedera_account_id, erc8004_id = EXCLUDED.erc8004_id,
         hcs14_uaid = EXCLUDED.hcs14_uaid, genome_json = EXCLUDED.genome_json, updated_at = EXCLUDED.updated_at`,
      [row.ensName, row.node, row.label, row.parentEnsName, row.generation, row.status, row.signerAddress,
        row.hederaAccountId, row.erc8004Id, row.hcs14Uaid, row.genomeJson == null ? null : JSON.stringify(row.genomeJson), row.updatedAt],
    );
  }

  async getAgent(ensName: string): Promise<AgentRow | null> {
    const res = await this.pool.query('SELECT * FROM darwinpool_agents WHERE ens_name = $1', [ensName]);
    return res.rows[0] ? pickAgent(res.rows[0]) : null;
  }

  async listAgents(): Promise<AgentRow[]> {
    const res = await this.pool.query('SELECT * FROM darwinpool_agents ORDER BY generation, ens_name');
    return res.rows.map(pickAgent);
  }

  async upsertPnlEvent(row: PnlEventRow): Promise<boolean> {
    const res = await this.pool.query(
      `INSERT INTO darwinpool_pnl_events (id, topic_id, sequence_number, agent, kind, category, amount, asset, counterparty, tx_id, chain, traffic_source, epoch_id, ts)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (sequence_number) DO NOTHING`,
      [row.id, row.topicId, row.sequenceNumber, row.agent, row.kind, row.category, row.amount, row.asset,
        row.counterparty, row.txId, row.chain, row.trafficSource, row.epochId, row.ts],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async listPnlEvents(filter: { agent?: string; epochId?: string }): Promise<PnlEventRow[]> {
    const conds: string[] = [];
    const params: unknown[] = [];
    if (filter.agent != null) { params.push(filter.agent); conds.push(`agent = $${params.length}`); }
    if (filter.epochId != null) { params.push(filter.epochId); conds.push(`epoch_id = $${params.length}`); }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const res = await this.pool.query(`SELECT * FROM darwinpool_pnl_events ${where} ORDER BY ts, sequence_number`, params);
    return res.rows.map(pickPnl);
  }

  async upsertDecision(row: DecisionRow): Promise<boolean> {
    const res = await this.pool.query(
      `INSERT INTO darwinpool_decisions (id, topic_id, sequence_number, agent, inputs_hash, model, prompt_hash, output_json, action, guardrail_status, guardrail_reason, tx_id, ts)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       ON CONFLICT (sequence_number) DO NOTHING`,
      [row.id, row.topicId, row.sequenceNumber, row.agent, row.inputsHash, row.model, row.promptHash,
        row.outputJson == null ? null : JSON.stringify(row.outputJson), row.action, row.guardrailStatus, row.guardrailReason, row.txId, row.ts],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async listDecisions(filter: { agent?: string }): Promise<DecisionRow[]> {
    const params: unknown[] = [];
    let where = '';
    if (filter.agent != null) { params.push(filter.agent); where = `WHERE agent = $1`; }
    const res = await this.pool.query(`SELECT * FROM darwinpool_decisions ${where} ORDER BY ts DESC, sequence_number DESC`, params);
    return res.rows.map(pickDecision);
  }

  async upsertReputation(row: ReputationRow): Promise<boolean> {
    const res = await this.pool.query(
      `INSERT INTO darwinpool_reputation (id, topic_id, sequence_number, agent, counterparty, score, comment, quote_tx_id, reasoning_hash, ts)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (sequence_number) DO NOTHING`,
      [row.id, row.topicId, row.sequenceNumber, row.agent, row.counterparty, row.score, row.comment, row.quoteTxId, row.reasoningHash, row.ts],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async listReputation(filter: { agent?: string }): Promise<ReputationRow[]> {
    const params: unknown[] = [];
    let where = '';
    if (filter.agent != null) { params.push(filter.agent); where = `WHERE agent = $1`; }
    const res = await this.pool.query(`SELECT * FROM darwinpool_reputation ${where} ORDER BY ts DESC`, params);
    return res.rows.map(pickReputation);
  }

  async upsertEvolution(row: EvolutionRow): Promise<boolean> {
    const res = await this.pool.query(
      `INSERT INTO darwinpool_evolution (id, topic_id, sequence_number, epoch_id, step, action, agent, parent, child, genome_diff_json, tx_ids_json, ts)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (sequence_number) DO NOTHING`,
      [row.id, row.topicId, row.sequenceNumber, row.epochId, row.step, row.action, row.agent, row.parent, row.child,
        row.genomeDiffJson == null ? null : JSON.stringify(row.genomeDiffJson), JSON.stringify(row.txIdsJson), row.ts],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async listEvolution(): Promise<EvolutionRow[]> {
    const res = await this.pool.query('SELECT * FROM darwinpool_evolution ORDER BY ts, step');
    return res.rows.map(pickEvolution);
  }

  async upsertHookEvent(row: HookEventRow): Promise<boolean> {
    const res = await this.pool.query(
      `INSERT INTO darwinpool_hook_events (id, chain_id, block_number, tx_hash, log_index, event_name, agent_node, pool_id, signer, fee_pips, toxicity_bps, reason, recipient, currency, amount, ts)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (tx_hash, log_index) DO NOTHING`,
      [row.id, row.chainId, row.blockNumber, row.txHash, row.logIndex, row.eventName, row.agentNode, row.poolId,
        row.signer, row.feePips, row.toxicityBps, row.reason, row.recipient, row.currency, row.amount, row.ts],
    );
    return (res.rowCount ?? 0) > 0;
  }

  async listHookEvents(filter: { agentNode?: string }): Promise<HookEventRow[]> {
    const params: unknown[] = [];
    let where = '';
    if (filter.agentNode != null) { params.push(filter.agentNode); where = `WHERE agent_node = $1`; }
    const res = await this.pool.query(`SELECT * FROM darwinpool_hook_events ${where} ORDER BY block_number DESC, log_index DESC`, params);
    return res.rows.map(pickHookEvent);
  }

  async upsertCcaAuction(row: CcaAuctionRow): Promise<void> {
    await this.pool.query(
      `INSERT INTO darwinpool_cca_auctions (child_node, child_ens_name, share_token, auction_address, currency, clearing_price, currency_raised, is_graduated, finalized, pool_id, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (child_node) DO UPDATE SET
         child_ens_name = EXCLUDED.child_ens_name, share_token = EXCLUDED.share_token,
         auction_address = EXCLUDED.auction_address, currency = EXCLUDED.currency,
         clearing_price = EXCLUDED.clearing_price, currency_raised = EXCLUDED.currency_raised,
         is_graduated = EXCLUDED.is_graduated, finalized = EXCLUDED.finalized,
         pool_id = EXCLUDED.pool_id, updated_at = EXCLUDED.updated_at`,
      [row.childNode, row.childEnsName, row.shareToken, row.auctionAddress, row.currency, row.clearingPrice,
        row.currencyRaised, row.isGraduated, row.finalized, row.poolId, row.updatedAt],
    );
  }

  async listCcaAuctions(): Promise<CcaAuctionRow[]> {
    const res = await this.pool.query('SELECT * FROM darwinpool_cca_auctions ORDER BY child_node');
    return res.rows.map(pickCca);
  }

  async getCursor(sourceKey: string): Promise<string | null> {
    const res = await this.pool.query('SELECT cursor_value FROM darwinpool_cursors WHERE source_key = $1', [sourceKey]);
    return res.rows[0] ? String(res.rows[0].cursor_value) : null;
  }

  async setCursor(sourceKey: string, cursorValue: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO darwinpool_cursors (source_key, cursor_value, updated_at) VALUES ($1,$2,$3)
       ON CONFLICT (source_key) DO UPDATE SET cursor_value = EXCLUDED.cursor_value, updated_at = EXCLUDED.updated_at`,
      [sourceKey, cursorValue, Date.now()],
    );
  }
}

export class InMemoryIndexerStore implements IndexerStore {
  private agents = new Map<string, AgentRow>();
  private pnl = new Map<string, PnlEventRow>();
  private decisions = new Map<string, DecisionRow>();
  private reputation = new Map<string, ReputationRow>();
  private evolution = new Map<string, EvolutionRow>();
  private hooks = new Map<string, HookEventRow>();
  private auctions = new Map<string, CcaAuctionRow>();
  private cursors = new Map<string, string>();

  async init(): Promise<void> {}
  async close(): Promise<void> {}

  async upsertAgent(row: AgentRow): Promise<void> {
    this.agents.set(row.ensName, { ...row });
  }

  async getAgent(ensName: string): Promise<AgentRow | null> {
    const r = this.agents.get(ensName);
    return r ? { ...r } : null;
  }

  async listAgents(): Promise<AgentRow[]> {
    return [...this.agents.values()].sort((a, b) => a.generation - b.generation || a.ensName.localeCompare(b.ensName)).map((r) => ({ ...r }));
  }

  async upsertPnlEvent(row: PnlEventRow): Promise<boolean> {
    for (const existing of this.pnl.values()) {
      if (existing.sequenceNumber === row.sequenceNumber) return false;
    }
    this.pnl.set(row.id, { ...row });
    return true;
  }

  async listPnlEvents(filter: { agent?: string | undefined; epochId?: string | undefined }): Promise<PnlEventRow[]> {
    return [...this.pnl.values()]
      .filter((r) => (filter.agent == null || r.agent === filter.agent) && (filter.epochId == null || r.epochId === filter.epochId))
      .sort((a, b) => a.ts - b.ts || a.sequenceNumber - b.sequenceNumber)
      .map((r) => ({ ...r }));
  }

  async upsertDecision(row: DecisionRow): Promise<boolean> {
    for (const existing of this.decisions.values()) {
      if (existing.sequenceNumber === row.sequenceNumber) return false;
    }
    this.decisions.set(row.id, { ...row });
    return true;
  }

  async listDecisions(filter: { agent?: string | undefined }): Promise<DecisionRow[]> {
    return [...this.decisions.values()]
      .filter((r) => filter.agent == null || r.agent === filter.agent)
      .sort((a, b) => b.ts - a.ts || b.sequenceNumber - a.sequenceNumber)
      .map((r) => ({ ...r }));
  }

  async upsertReputation(row: ReputationRow): Promise<boolean> {
    for (const existing of this.reputation.values()) {
      if (existing.sequenceNumber === row.sequenceNumber) return false;
    }
    this.reputation.set(row.id, { ...row });
    return true;
  }

  async listReputation(filter: { agent?: string | undefined }): Promise<ReputationRow[]> {
    return [...this.reputation.values()]
      .filter((r) => filter.agent == null || r.agent === filter.agent)
      .sort((a, b) => b.ts - a.ts)
      .map((r) => ({ ...r }));
  }

  async upsertEvolution(row: EvolutionRow): Promise<boolean> {
    for (const existing of this.evolution.values()) {
      if (existing.sequenceNumber === row.sequenceNumber) return false;
    }
    this.evolution.set(row.id, { ...row });
    return true;
  }

  async listEvolution(): Promise<EvolutionRow[]> {
    return [...this.evolution.values()].sort((a, b) => a.ts - b.ts || a.step - b.step).map((r) => ({ ...r }));
  }

  async upsertHookEvent(row: HookEventRow): Promise<boolean> {
    const key = `${row.txHash}:${row.logIndex}`;
    if (this.hooks.has(key)) return false;
    this.hooks.set(key, { ...row });
    return true;
  }

  async listHookEvents(filter: { agentNode?: string | undefined }): Promise<HookEventRow[]> {
    return [...this.hooks.values()]
      .filter((r) => filter.agentNode == null || r.agentNode === filter.agentNode)
      .sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex)
      .map((r) => ({ ...r }));
  }

  async upsertCcaAuction(row: CcaAuctionRow): Promise<void> {
    this.auctions.set(row.childNode, { ...row });
  }

  async listCcaAuctions(): Promise<CcaAuctionRow[]> {
    return [...this.auctions.values()].sort((a, b) => a.childNode.localeCompare(b.childNode)).map((r) => ({ ...r }));
  }

  async getCursor(sourceKey: string): Promise<string | null> {
    return this.cursors.get(sourceKey) ?? null;
  }

  async setCursor(sourceKey: string, cursorValue: string): Promise<void> {
    this.cursors.set(sourceKey, cursorValue);
  }
}

