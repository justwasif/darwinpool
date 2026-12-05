import type { AgentGenome, EvolutionEntry, PnlLedgerEntry, ReputationEntry, DecisionLogEntry } from '@darwinpool/shared';
import { EpochCheckpointStore } from './checkpoint.js';
import { genomeDiff, mutateGenome, makeSeededRng, type GenomeDiff } from './mutation.js';
import {
  evaluateEpochDecisions,
  scoreEpochFromHcsEntries,
  type EpochAgentScore,
  type EpochDecision,
  type EpochPolicy,
} from './scoring.js';

export interface FleetAgent {
  ensName: string;
  genome: AgentGenome;
  hederaAccountId?: string | undefined;
  address?: string | undefined;
}

export interface StepResult {
  txIds: string[];
  data?: Record<string, unknown> | undefined;
}

export interface EnsAdapter {
  revokeEac(agentEnsName: string): Promise<string[]>;
  setTextRecord(ensName: string, key: string, value: string): Promise<string[]>;
  createAgentSubname(input: { label: string; parentEnsName: string; ownerAddress: string }): Promise<{ ensName: string; node: string; txIds: string[] }>;
  delegateEac(parentEnsName: string, childEnsName: string): Promise<string[]>;
  writeRecords(ensName: string, records: Record<string, string>): Promise<string[]>;
  signConsent?(input: { parent: string; child: string }): Promise<string>;
}
export interface HederaAdapter {
  createAccount(): Promise<{ accountId: string; evmAddress: string; txIds: string[] }>;
  sweepToTreasury(accountId: string): Promise<string[]>;
}
export interface Erc8004Adapter {
  register(input: { ensName: string; address: string; genomeHash?: string }): Promise<{ agentId: string; registry: string; txIds: string[] }>;
}
export interface Hcs14Adapter {
  build(input: { ensName: string; address: string; erc8004AgentId: string }): Promise<{ uaid: string; document: Record<string, unknown> }>;
}
export interface CcaAdapter {
  launchSpeciation(input: { childNode: string; childEnsName: string; parentEnsName: string; epochId: string }): Promise<{ auctionAddress: string; txIds: string[] }>;
  finalizeSpeciation(input: { childNode: string; epochId: string }): Promise<{ txIds: string[] }>;
}
export interface KeystoreAdapter {
  saveAgentKeys(ensName: string, keys: { hederaAccountId: string; sepoliaAddress: string }): Promise<void>;
}
export interface HcsAdapter {
  readEpochEntries(epochId: string): Promise<{
    pnlEntries: PnlLedgerEntry[];
    reputationEntries?: ReputationEntry[];
    decisionEntries?: DecisionLogEntry[];
  }>;
  logEvolution(entry: EvolutionEntry): Promise<string>;
}
export interface MainnetEnsAdapter {
  sync(ensName: string, records?: Record<string, string>): Promise<string[]>;
}
export interface FleetStateAdapter {
  listLiving(): Promise<FleetAgent[]>;
  pruneAgent(ensName: string): Promise<string[]>;
  addAgent(agent: FleetAgent): Promise<void>;
  capitalAllocated?(ensName: string): number;
}

export interface EvolutionDeps {
  ens: EnsAdapter;
  hedera: HederaAdapter;
  erc8004: Erc8004Adapter;
  hcs14: Hcs14Adapter;
  cca: CcaAdapter;
  keystore: KeystoreAdapter;
  hcs: HcsAdapter;
  mainnetEns?: MainnetEnsAdapter | undefined;
  fleetState: FleetStateAdapter;
}

export interface EvolutionEngineOptions {
  deps: EvolutionDeps;
  checkpointFile: string;
  mode?: 'demo' | 'live' | undefined;
  epochLengthSeconds?: number | undefined;
  fleetDomain?: string | undefined;
  policy?: Partial<EpochPolicy> | undefined;
  builderControlledAddresses?: string[] | undefined;
  mutationRate?: number | undefined;
  rngSeed?: number | undefined;
  explorerBase?: { hedera?: string; sepolia?: string } | undefined;
  now?: (() => number) | undefined;
  onError?: ((err: unknown) => void) | undefined;
}

export interface EpochCloseReport {
  epochId: string;
  closedAt: number;
  scores: EpochAgentScore[];
  prunedAgents: string[];
  spawnedChild: { ensName: string; node: string; parent: string; genomeDiff: GenomeDiff[]; auctionAddress?: string } | null;
  txIds: string[];
  explorerLinks: string[];
  resumed: boolean;
}

const diffToRecord = (d: GenomeDiff[]): Record<string, never> =>
  Object.fromEntries(d.map((x) => [x.field, { old: x.old, new: x.new }])) as Record<string, never>;

export class EvolutionEngine {
  readonly store: EpochCheckpointStore;
  private readonly deps: EvolutionDeps;
  private readonly opts: EvolutionEngineOptions;
  private readonly now: () => number;
  private readonly policy: EpochPolicy;
  private readonly fleetDomain: string;
  readonly epochLengthSeconds: number;
  private timer: ReturnType<typeof setInterval> | undefined;
  private hcsStep = 0;
  private reports: EpochCloseReport[] = [];

  constructor(options: EvolutionEngineOptions) {
    this.opts = options;
    this.deps = options.deps;
    this.now = options.now ?? Date.now;
    this.store = new EpochCheckpointStore(options.checkpointFile, this.now);
    this.epochLengthSeconds = options.epochLengthSeconds ?? (options.mode === 'live' ? 86400 : 600);
    this.fleetDomain = options.fleetDomain ?? 'fleet.darwinpool.eth';
    this.policy = { pruneNegativeEpochs: 2, maxFleetSize: 8, speciationMarginThreshold: 0.1, ...options.policy };
  }

  startScheduler(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.closeEpoch().catch((e) => this.opts.onError?.(e));
    }, this.epochLengthSeconds * 1000);
    (this.timer as { unref?: () => void }).unref?.();
  }

  stopScheduler(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  listEpochs(): EpochCloseReport[] {
    return [...this.reports];
  }

  epochIdFor(nowTs: number): string {
    return `epoch-${Math.floor(nowTs / (this.epochLengthSeconds * 1000))}`;
  }

  private async step(epochId: string, key: string, fn: () => Promise<StepResult>): Promise<{ txIds: string[]; data: Record<string, unknown>; reused: boolean }> {
    const existing = this.store.getStep(epochId, key);
    if (existing) return { txIds: existing.txIds, data: existing.data, reused: true };
    const res = await fn();
    this.store.recordStep(epochId, key, { txIds: res.txIds, ...(res.data ? { data: res.data } : {}) });
    return { txIds: res.txIds, data: res.data ?? {}, reused: false };
  }

  private async log(epochId: string, key: string, entry: Omit<EvolutionEntry, 'version' | 'epochId' | 'step' | 'ts'>): Promise<string[]> {
    const r = await this.step(epochId, key, async () => {
      const txId = await this.deps.hcs.logEvolution({
        version: 1,
        epochId,
        step: this.hcsStep++,
        ts: this.now(),
        ...entry,
      } as EvolutionEntry);
      return { txIds: [txId] };
    });
    return r.txIds;
  }

  async closeEpoch(options: { epochId?: string; nowTs?: number } = {}): Promise<EpochCloseReport> {
    const nowTs = options.nowTs ?? this.now();
    const epochId = options.epochId ?? this.epochIdFor(nowTs);
    const resumed = Object.keys(this.store.getOrCreateEpoch(epochId).completedSteps).length > 0;
    this.hcsStep = Object.keys(this.store.getEpoch(epochId)?.completedSteps ?? {}).filter((k) => this.store.getStep(epochId, k)?.txIds.length && /hcs$|^epoch_|^score$|close_epoch/.test(k)).length;
    const allTx: string[] = [];
    const collect = (t: string[]) => void allTx.push(...t);

    const living = await this.deps.fleetState.listLiving();
    collect(await this.log(epochId, 'epoch_start', { action: 'epoch_start', txIds: [] }));

    const scoreStep = await this.step(epochId, 'score', async () => {
      const entries = await this.deps.hcs.readEpochEntries(epochId);
      const scores = scoreEpochFromHcsEntries({
        epochId,
        livingAgents: living.map((a) => a.ensName),
        capitalAllocatedByAgent: Object.fromEntries(living.map((a) => [a.ensName, this.deps.fleetState.capitalAllocated?.(a.ensName) ?? 100])),
        builderControlledAddresses: this.opts.builderControlledAddresses ?? [],
        priorConsecutiveNegativeEpochs: this.store.getConsecutiveNegativeEpochs(),
        pnlEntries: entries.pnlEntries,
        reputationEntries: entries.reputationEntries ?? [],
        decisionEntries: entries.decisionEntries ?? [],
      });
      const decision = evaluateEpochDecisions(scores, this.policy);
      return { txIds: [], data: { scores, decision } };
    });
    const scores = scoreStep.data.scores as EpochAgentScore[];
    const decision = scoreStep.data.decision as EpochDecision;
    if (!scoreStep.reused) this.store.setConsecutiveNegativeEpochs(decision.updatedConsecutiveNegativeEpochs);
    collect(await this.log(epochId, 'log:scored', { action: 'scored', txIds: [] }));

    for (const name of decision.prunedAgents) collect(await this.prune(epochId, name));

    let spawned: EpochCloseReport['spawnedChild'] = null;
    if (decision.speciatingAgent) {
      const parent = living.find((a) => a.ensName === decision.speciatingAgent);
      if (parent) {
        const r = await this.speciate(epochId, parent);
        collect(r.txIds);
        spawned = r.child;
      }
    }

    collect(await this.log(epochId, 'close_epoch', { action: 'epoch_closed', txIds: allTx.slice() }));
    this.store.markEpochCompleted(epochId);

    const h = this.opts.explorerBase?.hedera ?? 'https://hashscan.io/testnet/transaction/';
    const s = this.opts.explorerBase?.sepolia ?? 'https://sepolia.etherscan.io/tx/';
    const report: EpochCloseReport = {
      epochId,
      closedAt: this.now(),
      scores,
      prunedAgents: decision.prunedAgents,
      spawnedChild: spawned,
      txIds: allTx,
      explorerLinks: allTx.map((t) => (t.startsWith('0x') ? `${s}${t}` : `${h}${t}`)),
      resumed,
    };
    this.reports = [...this.reports.filter((r) => r.epochId !== epochId), report];
    return report;
  }

  private async prune(epochId: string, name: string): Promise<string[]> {
    const p = `prune:${name}`;
    const tx: string[] = [];
    const living = await this.deps.fleetState.listLiving();
    tx.push(...(await this.step(epochId, `${p}:revoke_ens`, async () => {
      const t = [
        ...(await this.deps.ens.revokeEac(name)),
        ...(await this.deps.ens.setTextRecord(name, 'darwinpool.status', 'pruned')),
        ...(await this.deps.fleetState.pruneAgent(name)),
      ];
      return { txIds: t };
    })).txIds);
    if (this.deps.mainnetEns) {
      const m = this.deps.mainnetEns;
      tx.push(...(await this.step(epochId, `${p}:sync_mainnet`, async () => ({ txIds: await m.sync(name, { 'darwinpool.status': 'pruned' }) }))).txIds);
    }
    const acct = living.find((a) => a.ensName === name)?.hederaAccountId;
    tx.push(...(await this.step(epochId, `${p}:sweep_treasury`, async () => ({
      txIds: acct ? await this.deps.hedera.sweepToTreasury(acct) : [],
    }))).txIds);
    tx.push(...(await this.log(epochId, `${p}:log_hcs`, { action: 'prune', agent: name, txIds: tx.slice() })));
    return tx;
  }

  private async speciate(epochId: string, parent: FleetAgent): Promise<{ txIds: string[]; child: NonNullable<EpochCloseReport['spawnedChild']> }> {
    const sp = `speciate:${parent.ensName}`;
    const tx: string[] = [];
    const parentLabel = parent.ensName.split('.')[0] ?? parent.ensName;
    const gen = parent.genome.generation + 1;
    const label = `${parentLabel.replace(/-g\d+$/, '')}-g${gen}`;
    const childEns = `${label}.${this.fleetDomain}`;

    const mut = await this.step(epochId, `${sp}:mutate`, async () => {
      const seed = [...epochId].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, this.opts.rngSeed ?? 7);
      const { child, diff } = mutateGenome(parent.genome, {
        childLabel: label,
        childEnsName: childEns,
        generation: gen,
        mutationRate: this.opts.mutationRate ?? 0.1,
        rng: makeSeededRng(seed),
      });
      return { txIds: [], data: { child, diff: diff.length ? diff : genomeDiff(parent.genome, child) } };
    });
    const childGenome = mut.data.child as AgentGenome;
    const diff = mut.data.diff as GenomeDiff[];

    const acct = await this.step(epochId, `${sp}:create_hedera`, async () => {
      const a = await this.deps.hedera.createAccount();
      await this.deps.keystore.saveAgentKeys(childEns, { hederaAccountId: a.accountId, sepoliaAddress: a.evmAddress });
      return { txIds: a.txIds, data: { accountId: a.accountId, address: a.evmAddress } };
    });
    tx.push(...acct.txIds);
    const address = acct.data.address as string;
    const accountId = acct.data.accountId as string;

    const mint = await this.step(epochId, `${sp}:mint_ens`, async () => {
      const r = await this.deps.ens.createAgentSubname({ label, parentEnsName: this.fleetDomain, ownerAddress: address });
      return { txIds: r.txIds, data: { ensName: r.ensName, node: r.node } };
    });
    tx.push(...mint.txIds);
    const node = mint.data.node as string;

    tx.push(...(await this.step(epochId, `${sp}:delegate_eac`, async () => ({
      txIds: await this.deps.ens.delegateEac(parent.ensName, childEns),
    }))).txIds);

    const reg = await this.step(epochId, `${sp}:register_erc8004`, async () => {
      const r = await this.deps.erc8004.register({ ensName: childEns, address });
      return { txIds: r.txIds, data: { agentId: r.agentId, registry: r.registry } };
    });
    tx.push(...reg.txIds);

    const h14 = await this.step(epochId, `${sp}:build_hcs14`, async () => {
      const r = await this.deps.hcs14.build({ ensName: childEns, address, erc8004AgentId: reg.data.agentId as string });
      return { txIds: [], data: { uaid: r.uaid, document: r.document } };
    });

    let records: Record<string, string> = {};
    const rec = await this.step(epochId, `${sp}:write_ens_records`, async () => {
      const consent = (await this.deps.ens.signConsent?.({ parent: parent.ensName, child: childEns })) ?? '';
      records = {
        [`agent-registration[${reg.data.registry as string}][${reg.data.agentId as string}]`]: '1',
        'agent-context': JSON.stringify({ parent: parent.ensName, genome: childGenome.id }),
        'agent-endpoint[web]': `https://${childEns}`,
        'agent-consent': consent,
        'hcs14.uaid': h14.data.uaid as string,
        'darwinpool.status': 'active',
        'darwinpool.parent': parent.ensName,
        'darwinpool.generation': String(gen),
        'darwinpool.hedera': accountId,
        'darwinpool.genome': JSON.stringify(childGenome),
      };
      return { txIds: await this.deps.ens.writeRecords(childEns, records), data: { records } };
    });
    tx.push(...rec.txIds);
    records = rec.data.records as Record<string, string>;

    if (this.deps.mainnetEns) {
      const m = this.deps.mainnetEns;
      tx.push(...(await this.step(epochId, `${sp}:sync_mainnet`, async () => ({ txIds: await m.sync(childEns, records) }))).txIds);
    }

    const cca = await this.step(epochId, `${sp}:launch_cca`, async () => {
      const r = await this.deps.cca.launchSpeciation({ childNode: node, childEnsName: childEns, parentEnsName: parent.ensName, epochId });
      return { txIds: r.txIds, data: { auctionAddress: r.auctionAddress } };
    });
    tx.push(...cca.txIds);

    await this.step(epochId, `${sp}:add_fleet`, async () => {
      await this.deps.fleetState.addAgent({ ensName: childEns, genome: childGenome, hederaAccountId: accountId, address });
      return { txIds: [] };
    });

    const dr = diffToRecord(diff);
    await this.log(epochId, `${sp}:log_hcs`, { action: 'speciate', parent: parent.ensName, child: childEns, genomeDiff: dr, txIds: tx.slice() });
    await this.log(epochId, `${sp}:log_cca_hcs`, { action: 'cca_launched', parent: parent.ensName, child: childEns, genomeDiff: dr, txIds: cca.txIds });

    return {
      txIds: tx,
      child: { ensName: childEns, node, parent: parent.ensName, genomeDiff: diff, auctionAddress: cca.data.auctionAddress as string },
    };
  }

  async finalizeSpeciation(childNode: string, epochId: string): Promise<string[]> {
    const r = await this.step(epochId, `speciate:${childNode}:finalize_cca`, async () => ({
      txIds: (await this.deps.cca.finalizeSpeciation({ childNode, epochId })).txIds,
    }));
    await this.log(epochId, `speciate:${childNode}:log_finalize`, { action: 'cca_finalized', child: childNode, txIds: r.txIds });
    return r.txIds;
  }
}
