import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentGenome, EvolutionEntry, PnlLedgerEntry } from '@darwinpool/shared';
import {
  EvolutionEngine,
  createAdminCloseEpochHandler,
  genomeDiff,
  makeSeededRng,
  mutateGenome,
  scoreEpochFromHcsEntries,
  type EvolutionDeps,
  type FleetAgent,
} from '../src/index.js';

const genome = (id: string): AgentGenome => ({
  id,
  name: `${id}.fleet.darwinpool.eth`,
  generation: 0,
  parentId: null,
  model: 'gemini-2.5-flash',
  llmCallCadence: 10,
  quotePriceUsdc: 0.5,
  riskAppetite: 0.5,
  featureWeights: { volatility: 0.25, orderFlowImbalance: 0.25, newsSentiment: 0.25, liquidityDepth: 0.25 },
  hedgingPolicy: { toxicityTrigger: 0.5, maxHedgeFraction: 0.5, perTradeCapUsdc: 100, perEpochCapUsdc: 1000, humanApprovalThresholdUsdc: 500 },
  spendingPolicy: { maxInferenceCostPerQuoteUsdc: 0.1, minMarginTarget: 0.1, priceAdjustmentStep: 0.05 },
});

const pnl = (agent: string, kind: 'revenue' | 'cost', amount: number, extra: Partial<PnlLedgerEntry> = {}): PnlLedgerEntry => ({
  version: 1,
  agent,
  kind,
  category: kind === 'revenue' ? 'quote' : 'inference',
  amount,
  asset: 'USDC',
  counterparty: '0xcustomer',
  txId: `tx-${Math.random()}`,
  chain: 'hedera',
  ts: 1000,
  trafficSource: 'external',
  epochId: 'e1',
  ...extra,
});

const BUILDER = '0xbuilder';

function makeDeps(opts: { failOnceAfterCreate?: boolean } = {}) {
  const calls: Record<string, number> = {};
  const hcsLog: EvolutionEntry[] = [];
  const captured: { delegate?: string[]; recordsName?: string; records?: Record<string, string> } = {};
  const count = (k: string) => (calls[k] = (calls[k] ?? 0) + 1);
  const fleet: FleetAgent[] = [
    { ensName: 'good.fleet.darwinpool.eth', genome: genome('good'), hederaAccountId: '0.0.1' },
    { ensName: 'bad.fleet.darwinpool.eth', genome: genome('bad'), hederaAccountId: '0.0.2' },
    { ensName: 'wash.fleet.darwinpool.eth', genome: genome('wash'), hederaAccountId: '0.0.3' },
  ];
  let failNext = opts.failOnceAfterCreate ?? false;
  const deps: EvolutionDeps = {
    ens: {
      revokeEac: async () => (count('revokeEac'), ['0xrevoke']),
      setTextRecord: async (n, k, v) => (count(`text:${k}=${v}`), ['0xtext']),
      createAgentSubname: async ({ label }) => {
        count('mint');
        if (failNext) {
          failNext = false;
          throw new Error('crash after create_hedera');
        }
        return { ensName: `${label}.fleet.darwinpool.eth`, node: `0xnode-${label}`, txIds: ['0xmint'] };
      },
      delegateEac: async (p, c) => (count('delegate'), (captured.delegate = [p, c]), ['0xdelegate']),
      writeRecords: async (n, r) => (
        count('records'), (captured.recordsName = n), (captured.records = r), (calls['recordKeys'] = Object.keys(r).length), ['0xrecords']
      ),
      signConsent: async () => '0xsig',
    },
    hedera: {
      createAccount: async () => (count('createAccount'), { accountId: '0.0.99', evmAddress: '0xchild', txIds: ['0.0.1@create'] }),
      sweepToTreasury: async () => (count('sweep'), ['0.0.1@sweep']),
    },
    erc8004: { register: async () => (count('erc8004'), { agentId: '7', registry: '0xreg', txIds: ['0xerc'] }) },
    hcs14: { build: async () => (count('hcs14'), { uaid: 'uaid:1', document: {} }) },
    cca: {
      launchSpeciation: async () => (count('cca'), { auctionAddress: '0xauction', txIds: ['0xcca'] }),
      finalizeSpeciation: async () => (count('finalize'), { txIds: ['0xfin'] }),
    },
    keystore: { saveAgentKeys: async () => void count('keystore') },
    hcs: {
      readEpochEntries: async () => ({
        pnlEntries: [
          pnl('good.fleet.darwinpool.eth', 'revenue', 100),
          pnl('good.fleet.darwinpool.eth', 'cost', 10),
          pnl('bad.fleet.darwinpool.eth', 'revenue', 5),
          pnl('bad.fleet.darwinpool.eth', 'cost', 50),
          pnl('wash.fleet.darwinpool.eth', 'revenue', 500, { counterparty: BUILDER }),
          pnl('wash.fleet.darwinpool.eth', 'revenue', 500, { trafficSource: 'test' }),
          pnl('wash.fleet.darwinpool.eth', 'cost', 40),
        ],
      }),
      logEvolution: async (e) => (hcsLog.push(e), `0.0.5@log${hcsLog.length}`),
    },
    fleetState: {
      listLiving: async () => fleet.filter((a) => !calls[`pruned:${a.ensName}`]),
      pruneAgent: async (n) => (calls[`pruned:${n}`] = 1, ['0xprune']),
      addAgent: async (a) => void fleet.push(a),
    },
  };
  return { deps, calls, hcsLog, captured };
}

const mk = (deps: EvolutionDeps, file: string) =>
  new EvolutionEngine({
    deps,
    checkpointFile: file,
    builderControlledAddresses: [BUILDER],
    policy: { pruneNegativeEpochs: 1, maxFleetSize: 8, speciationMarginThreshold: 0.1 },
  });
const tmpFile = () => join(mkdtempSync(join(tmpdir(), 'evo-')), 'cp.json');

describe('mutation', () => {
  it('is deterministic, bounded, and diffs', () => {
    const opts = { childLabel: 'c', childEnsName: 'c.eth', generation: 1, mutationRate: 0.3 };
    const a = mutateGenome(genome('p'), { ...opts, rng: makeSeededRng(1) });
    const b = mutateGenome(genome('p'), { ...opts, rng: makeSeededRng(1) });
    expect(a.child).toEqual(b.child);
    const w = a.child.featureWeights;
    expect(Object.values(w).reduce((x, y) => x + y, 0)).toBeCloseTo(1, 5);
    for (const v of Object.values(w)) expect(v).toBeGreaterThanOrEqual(0);
    expect(a.child.riskAppetite).toBeLessThanOrEqual(1);
    expect(genomeDiff(genome('p'), a.child).length).toBeGreaterThan(0);
  });
  it('keeps every gaussian-mutated field in bounds across seeds', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const { child } = mutateGenome(genome('p'), { childLabel: 'c', childEnsName: 'c.eth', generation: 1, mutationRate: 0.5, rng: makeSeededRng(seed) });
      expect(child.riskAppetite).toBeGreaterThanOrEqual(0);
      expect(child.riskAppetite).toBeLessThanOrEqual(1);
      expect(child.quotePriceUsdc).toBeGreaterThanOrEqual(0);
      expect(child.llmCallCadence).toBeGreaterThanOrEqual(1);
      expect(child.hedgingPolicy.toxicityTrigger).toBeLessThanOrEqual(1);
      expect(child.parentId).toBe('p');
    }
  });
  it('seeded rng is deterministic and differs by seed', () => {
    const a = makeSeededRng(5);
    const b = makeSeededRng(5);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(makeSeededRng(5)()).not.toBe(makeSeededRng(6)());
  });
  it('swaps model when swapProb=1', () => {
    const { child } = mutateGenome(genome('p'), { childLabel: 'c', childEnsName: 'c.eth', generation: 1, mutationRate: 0.1, swapProb: 1, rng: makeSeededRng(3) });
    expect(child.model).not.toBe('gemini-2.5-flash');
  });
});

describe('scoring', () => {
  it('excludes test and builder revenue', () => {
    const s = scoreEpochFromHcsEntries({
      epochId: 'e1',
      livingAgents: ['wash', 'real'],
      capitalAllocatedByAgent: 100,
      builderControlledAddresses: [BUILDER],
      pnlEntries: [
        pnl('wash', 'revenue', 500, { counterparty: BUILDER }),
        pnl('wash', 'revenue', 500, { trafficSource: 'test' }),
        pnl('wash', 'cost', 40),
        pnl('real', 'revenue', 100),
      ],
    });
    const wash = s.find((x) => x.agent === 'wash')!;
    expect(wash.revenue).toBe(0);
    expect(wash.netMargin).toBeLessThan(0);
    expect(wash.excludedTestRevenue).toBe(500);
    expect(wash.excludedBuilderRevenue).toBe(500);
  });
});

describe('engine', () => {
  it('runs a full epoch close', async () => {
    const { deps, calls, hcsLog, captured } = makeDeps();
    const engine = mk(deps, tmpFile());
    const r = await engine.closeEpoch({ epochId: 'e1' });
    expect(captured.delegate).toEqual(['good.fleet.darwinpool.eth', 'good-g1.fleet.darwinpool.eth']);
    expect(captured.recordsName).toBe('good-g1.fleet.darwinpool.eth');
    const keys = Object.keys(captured.records!);
    expect(keys.some((k) => k.startsWith('agent-registration[0xreg][7]'))).toBe(true);
    for (const k of ['agent-context', 'agent-endpoint[web]', 'agent-consent', 'hcs14.uaid', 'darwinpool.status', 'darwinpool.parent']) expect(keys).toContain(k);
    expect(captured.records!['agent-consent']).toBe('0xsig');
    expect(captured.records!['hcs14.uaid']).toBe('uaid:1');
    expect(captured.records!['darwinpool.parent']).toBe('good.fleet.darwinpool.eth');
    expect(r.spawnedChild?.auctionAddress).toBe('0xauction');
    expect(r.txIds).toEqual(expect.arrayContaining(['0xcca', '0xerc', '0xdelegate', '0xrecords', '0xmint']));
    const spec = hcsLog.find((e) => e.action === 'speciate')!;
    expect(spec.parent).toBe('good.fleet.darwinpool.eth');
    expect(Object.keys(spec.genomeDiff ?? {}).length).toBeGreaterThan(0);
    expect(spec.txIds.length).toBeGreaterThan(0);
    expect(hcsLog.find((e) => e.action === 'cca_launched')!.txIds).toContain('0xcca');
    expect(hcsLog.filter((e) => e.action === 'prune').map((e) => e.agent).sort()).toEqual(['bad.fleet.darwinpool.eth', 'wash.fleet.darwinpool.eth']);
    expect(r.prunedAgents).toContain('wash.fleet.darwinpool.eth');
    expect(r.prunedAgents).toContain('bad.fleet.darwinpool.eth');
    expect(r.spawnedChild?.parent).toBe('good.fleet.darwinpool.eth');
    expect(r.spawnedChild?.ensName).toBe('good-g1.fleet.darwinpool.eth');
    expect(calls['text:darwinpool.status=pruned']).toBe(2);
    expect(calls['sweep']).toBe(2);
    for (const k of ['delegate', 'erc8004', 'hcs14', 'cca', 'records', 'keystore']) expect(calls[k]).toBe(1);
    expect(calls['recordKeys']).toBeGreaterThanOrEqual(8);
    const actions = hcsLog.map((e) => e.action);
    for (const a of ['epoch_start', 'scored', 'prune', 'speciate', 'cca_launched', 'epoch_closed']) expect(actions).toContain(a);
    expect(r.explorerLinks.length).toBe(r.txIds.length);
    await engine.finalizeSpeciation(r.spawnedChild!.node, 'e1');
    expect(hcsLog.at(-1)?.action).toBe('cca_finalized');
  });

  it('resumes after a crash without repeating steps', async () => {
    const file = tmpFile();
    const { deps, calls } = makeDeps({ failOnceAfterCreate: true });
    await expect(mk(deps, file).closeEpoch({ epochId: 'e1' })).rejects.toThrow('crash');
    expect(calls['createAccount']).toBe(1);
    const r = await mk(deps, file).closeEpoch({ epochId: 'e1' });
    expect(calls['createAccount']).toBe(1);
    expect(calls['cca']).toBe(1);
    expect(r.resumed).toBe(true);
    expect(r.spawnedChild).not.toBeNull();
  });
});

describe('admin trigger', () => {
  const req = (headers: Record<string, string> = {}, method = 'POST', path = '/v1/evolution/close-epoch') =>
    new Request(`http://x${path}`, { method, headers, body: method === 'POST' ? '{"epochId":"e1"}' : null });

  it('rejects bad keys and returns report with valid key', async () => {
    const { deps } = makeDeps();
    const h = createAdminCloseEpochHandler({ engine: mk(deps, tmpFile()), adminApiKey: 'secret' });
    expect((await h(req())).status).toBe(401);
    expect((await h(req({ 'x-admin-api-key': 'nope' }))).status).toBe(401);
    const ok = await h(req({ authorization: 'Bearer secret' }));
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { prunedAgents: string[] };
    expect(body.prunedAgents.length).toBe(2);
    const list = await h(req({ 'x-admin-api-key': 'secret' }, 'GET', '/v1/evolution/epochs'));
    expect(list.status).toBe(200);
  });

  it('returns 409 while a close is running', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const engine = {
      closeEpoch: async () => {
        await gate;
        return {} as never;
      },
      listEpochs: () => [],
    };
    const h = createAdminCloseEpochHandler({ engine, adminApiKey: 'secret' });
    const first = h(req({ 'x-admin-api-key': 'secret' }));
    await new Promise((r) => setTimeout(r, 10));
    expect((await h(req({ 'x-admin-api-key': 'secret' }))).status).toBe(409);
    release();
    expect((await first).status).toBe(200);
  });
});
