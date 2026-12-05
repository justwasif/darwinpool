import { describe, expect, it } from 'vitest';
import { encodeAbiParameters, toEventSelector } from 'viem';
import { createIndexerApp } from '../src/api.js';
import { InMemoryIndexerStore } from '../src/db.js';
import {
  DARWIN_FEE_HOOK_EVENTS,
  EvmEventIngestor,
  FLEET_CONTROLLER_EVENTS,
  HcsMirrorIngestor,
  type EvmLogLike,
} from '../src/ingest.js';

const MIRROR = 'https://mirror.test';
const TOPICS = { pnl: '0.0.1001', decisions: '0.0.1002', reputation: '0.0.1003', evolution: '0.0.1004' };

function b64(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64');
}

function jsonResponse(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body };
}

function makeFetch(routes: Record<string, unknown>) {
  const calls: string[] = [];
  const impl = async (url: string) => {
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) return jsonResponse({ messages: [] });
    return jsonResponse(routes[key]);
  };
  return { impl, calls };
}

const PNL_ENTRY = {
  version: 1,
  agent: 'momentum.eth',
  kind: 'revenue',
  category: 'quote',
  amount: 12.5,
  asset: 'USDC',
  counterparty: '0xbuyer',
  txId: '0x1111111111111111111111111111111111111111111111111111111111111111',
  chain: 'sepolia',
  trafficSource: 'external',
  epochId: 'epoch-1',
  ts: 1000,
};

const DECISION_ENTRY = {
  version: 1,
  agent: 'momentum.eth',
  inputsHash: '0x' + '11'.repeat(32),
  model: 'gemini',
  promptHash: '0x' + '22'.repeat(32),
  output: { ok: true },
  action: 'quote',
  guardrailStatus: 'allowed',
  txId: '0x' + '33'.repeat(32),
  ts: 1001,
};

const REPUTATION_ENTRY = {
  version: 1,
  agent: 'momentum.eth',
  counterparty: '0xbuyer',
  score: 0.8,
  comment: 'good',
  quoteTxId: '0x' + '44'.repeat(32),
  reasoningHash: '0x' + '55'.repeat(32),
  ts: 1002,
};

const EVOLUTION_ENTRY = {
  version: 1,
  epochId: 'epoch-1',
  step: 1,
  action: 'speciate',
  agent: 'momentum.eth',
  parent: 'momentum.eth',
  child: 'child.eth',
  genomeDiff: { quotePriceUsdc: 1 },
  txIds: ['0x' + '66'.repeat(32)],
  ts: 1003,
};

describe('HcsMirrorIngestor', () => {
  it('decodes and stores all four topic types', async () => {
    const store = new InMemoryIndexerStore();
    await store.init();
    const fetchImpl = makeFetch({
      '/topics/0.0.1001/messages': { messages: [{ sequence_number: 1, message_base64: b64(PNL_ENTRY) }] },
      '/topics/0.0.1002/messages': { messages: [{ sequence_number: 2, message_base64: b64(DECISION_ENTRY) }] },
      '/topics/0.0.1003/messages': { messages: [{ sequence_number: 3, message_base64: b64(REPUTATION_ENTRY) }] },
      '/topics/0.0.1004/messages': { messages: [{ sequence_number: 4, message_base64: b64(EVOLUTION_ENTRY) }] },
    });
    const ingestor = new HcsMirrorIngestor({ store, mirrorUrl: MIRROR, topics: TOPICS, fetchImpl: fetchImpl.impl });
    const count = await ingestor.runOnce();
    expect(count).toBe(4);
    expect((await store.listPnlEvents({}))).toHaveLength(1);
    expect((await store.listDecisions({}))).toHaveLength(1);
    expect((await store.listReputation({}))).toHaveLength(1);
    expect((await store.listEvolution())).toHaveLength(1);
  });

  it('deduplicates by cursor across repeated polls', async () => {
    const store = new InMemoryIndexerStore();
    await store.init();
    const fetchImpl = makeFetch({
      '/topics/0.0.1001/messages': { messages: [{ sequence_number: 1, message_base64: b64(PNL_ENTRY) }] },
    });
    const ingestor = new HcsMirrorIngestor({ store, mirrorUrl: MIRROR, topics: TOPICS, fetchImpl: fetchImpl.impl });
    await ingestor.runOnce();
    const second = await ingestor.runOnce();
    expect(second).toBe(0);
    expect((await store.listPnlEvents({}))).toHaveLength(1);
    expect(await store.getCursor('hcs:0.0.1001')).toBe('1');
    // The second poll must advance the mirror query past the processed sequence.
    expect(fetchImpl.calls.some((u) => u.includes('sequencenumber=gt:1'))).toBe(true);
  });

  it('skips messages that fail shared schema validation', async () => {
    const store = new InMemoryIndexerStore();
    await store.init();
    const fetchImpl = makeFetch({
      '/topics/0.0.1001/messages': { messages: [{ sequence_number: 1, message_base64: b64({ version: 9 }) }] },
    });
    const ingestor = new HcsMirrorIngestor({ store, mirrorUrl: MIRROR, topics: TOPICS, fetchImpl: fetchImpl.impl });
    expect(await ingestor.runOnce()).toBe(0);
    expect((await store.listPnlEvents({}))).toHaveLength(0);
  });
});

describe('EvmEventIngestor', () => {
  const feeHook = '0x00000000000000000000000000000000000000f1';
  const fleet = '0x00000000000000000000000000000000000000f2';

  function log(overrides: Partial<EvmLogLike>): EvmLogLike {
    return {
      address: feeHook,
      blockNumber: 100n,
      transactionHash: '0x' + 'ab'.repeat(32),
      logIndex: 0,
      data: '0x',
      topics: [],
      ...overrides,
    };
  }

  /** Builds real log topics: [event signature, ...encoded indexed args]. */
  function topicsFor(
    abiItem: { type: 'event'; name: string },
    indexed: { type: string; value: unknown }[],
  ): `0x${string}`[] {
    return [
      toEventSelector(abiItem as never),
      ...indexed.map((i) => encodeAbiParameters([{ type: i.type } as never], [i.value] as never) as `0x${string}`),
    ];
  }

  it('decodes QuoteApplied and QuoteRejected from DarwinFeeHook', async () => {
    const store = new InMemoryIndexerStore();
    await store.init();
    const node = '0x' + '01'.repeat(32);
    const poolId = '0x' + '02'.repeat(32);
    const signer = '0x00000000000000000000000000000000000000aa';
    const appliedTopics = topicsFor(DARWIN_FEE_HOOK_EVENTS.QuoteApplied, [
      { type: 'bytes32', value: node },
      { type: 'bytes32', value: poolId },
    ]);
    const rejectedTopics = topicsFor(DARWIN_FEE_HOOK_EVENTS.QuoteRejected, [{ type: 'address', value: signer }]);
    const publicClient = {
      getLogs: async (params: { event: { name?: string } }) => {
        const name = params.event.name;
        if (name === 'QuoteApplied') {
          return [log({
            topics: appliedTopics,
            data: encodeAbiParameters([{ type: 'uint24' }, { type: 'uint256' }], [3000, 0]),
          })];
        }
        if (name === 'QuoteRejected') {
          return [log({
            logIndex: 1,
            topics: rejectedTopics,
            data: encodeAbiParameters([{ type: 'uint8' }], [1]),
          })];
        }
        return [];
      },
    };
    const ingestor = new EvmEventIngestor({
      store,
      publicClient: publicClient as never,
      addresses: { feeHook },
      chainId: 11155111,
      startBlock: 0n,
    });
    await ingestor.runOnce();
    const events = await store.listHookEvents({});
    const appliedEvent = events.find((e) => e.eventName === 'QuoteApplied');
    const rejectedEvent = events.find((e) => e.eventName === 'QuoteRejected');
    expect(appliedEvent?.agentNode).toBe(node);
    expect(appliedEvent?.poolId).toBe(poolId);
    expect(appliedEvent?.feePips).toBe(3000);
    expect(rejectedEvent?.signer?.toLowerCase()).toBe(signer.toLowerCase());
    expect(rejectedEvent?.reason).toBe('InvalidSignature');
  });

  it('decodes AgentRegistered and AgentPruned from FleetController', async () => {
    const store = new InMemoryIndexerStore();
    await store.init();
    const node = '0x' + '03'.repeat(32);
    const parent = '0x' + '00'.repeat(32);
    const signer = '0x00000000000000000000000000000000000000bb';
    const recipient = '0x00000000000000000000000000000000000000cc';
    const registeredTopics = topicsFor(FLEET_CONTROLLER_EVENTS.AgentRegistered, [
      { type: 'bytes32', value: node },
      { type: 'address', value: signer },
      { type: 'bytes32', value: parent },
    ]);
    const prunedTopics = topicsFor(FLEET_CONTROLLER_EVENTS.AgentPruned, [
      { type: 'bytes32', value: node },
      { type: 'address', value: signer },
    ]);
    const prunedData = encodeAbiParameters([{ type: 'bytes32' }], ['0x' + '04'.repeat(32)]);
    const publicClient = {
      getLogs: async (params: { event: { name?: string } }) => {
        const name = params.event.name;
        if (name === 'AgentRegistered') {
          return [log({
            address: fleet,
            topics: registeredTopics,
            data: encodeAbiParameters([{ type: 'uint64' }, { type: 'address' }], [1, recipient]),
          })];
        }
        if (name === 'AgentPruned') {
          return [log({ address: fleet, logIndex: 1, topics: prunedTopics, data: prunedData })];
        }
        return [];
      },
    };
    const ingestor = new EvmEventIngestor({
      store,
      publicClient: publicClient as never,
      addresses: { fleetController: fleet },
      chainId: 11155111,
    });
    await ingestor.runOnce();
    const events = await store.listHookEvents({});
    expect(events.find((e) => e.eventName === 'AgentRegistered')?.agentNode).toBe(node);
    expect(events.find((e) => e.eventName === 'AgentRegistered')?.signer?.toLowerCase()).toBe(signer.toLowerCase());
    expect(events.find((e) => e.eventName === 'AgentPruned')?.agentNode).toBe(node);
  });

  it('is idempotent across polls via the block cursor', async () => {
    const store = new InMemoryIndexerStore();
    await store.init();
    const node = '0x' + '05'.repeat(32);
    const appliedTopics = topicsFor(DARWIN_FEE_HOOK_EVENTS.QuoteApplied, [
      { type: 'bytes32', value: node },
      { type: 'bytes32', value: '0x' + '02'.repeat(32) },
    ]);
    const publicClient = {
      getLogs: async (params: { event: { name?: string } }) => {
        if (params.event.name === 'QuoteApplied') {
          return [log({
            topics: appliedTopics,
            data: encodeAbiParameters([{ type: 'uint24' }, { type: 'uint256' }], [100, 0]),
          })];
        }
        return [];
      },
    };
    const ingestor = new EvmEventIngestor({
      store,
      publicClient: publicClient as never,
      addresses: { feeHook },
      chainId: 11155111,
      blockRange: 100n,
    });
    await ingestor.runOnce();
    await ingestor.runOnce();
    expect((await store.listHookEvents({})).length).toBe(1);
    expect(await store.getCursor('evm:11155111')).toBe('200');
  });
});

describe('Indexer REST API', () => {
  const builder = '0xbuilder';

  async function seeded(): Promise<InMemoryIndexerStore> {
    const store = new InMemoryIndexerStore();
    await store.init();
    await store.upsertAgent({
      ensName: 'momentum.eth',
      node: '0x' + '01'.repeat(32),
      label: 'Momentum',
      parentEnsName: null,
      generation: 0,
      status: 'alive',
      signerAddress: '0xsigner',
      hederaAccountId: '0.0.1234',
      erc8004Id: '8004',
      hcs14Uaid: 'uaid',
      genomeJson: { id: 'momentum' },
      updatedAt: 1,
    });
    await store.upsertAgent({
      ensName: 'child.eth',
      node: '0x' + '02'.repeat(32),
      label: 'Child',
      parentEnsName: 'momentum.eth',
      generation: 1,
      status: 'alive',
      signerAddress: '0xsigner2',
      hederaAccountId: '0.0.1235',
      erc8004Id: null,
      hcs14Uaid: null,
      genomeJson: null,
      updatedAt: 1,
    });
    await store.upsertPnlEvent({
      id: 'p1', topicId: TOPICS.pnl, sequenceNumber: 1, agent: 'momentum.eth', kind: 'revenue',
      category: 'quote', amount: 100, asset: 'USDC', counterparty: '0xrealbuyer', txId: '0x' + '11'.repeat(32),
      chain: 'sepolia', trafficSource: 'external', epochId: 'epoch-1', ts: 10,
    });
    await store.upsertPnlEvent({
      id: 'p2', topicId: TOPICS.pnl, sequenceNumber: 2, agent: 'momentum.eth', kind: 'revenue',
      category: 'quote', amount: 50, asset: 'USDC', counterparty: '0xtestbuyer', txId: '0x' + '12'.repeat(32),
      chain: 'sepolia', trafficSource: 'test', epochId: 'epoch-1', ts: 11,
    });
    await store.upsertPnlEvent({
      id: 'p3', topicId: TOPICS.pnl, sequenceNumber: 3, agent: 'momentum.eth', kind: 'revenue',
      category: 'quote', amount: 70, asset: 'USDC', counterparty: builder, txId: '0x' + '13'.repeat(32),
      chain: 'sepolia', trafficSource: 'external', epochId: 'epoch-1', ts: 12,
    });
    await store.upsertPnlEvent({
      id: 'p4', topicId: TOPICS.pnl, sequenceNumber: 4, agent: 'momentum.eth', kind: 'cost',
      category: 'inference', amount: 5, asset: 'USDC', counterparty: '0xprovider', txId: '0x' + '14'.repeat(32),
      chain: 'sepolia', trafficSource: 'external', epochId: 'epoch-1', ts: 13,
    });
    await store.upsertDecision({
      id: 'd1', topicId: TOPICS.decisions, sequenceNumber: 5, agent: 'momentum.eth',
      inputsHash: '0x' + '21'.repeat(32), model: 'gemini', promptHash: '0x' + '22'.repeat(32),
      outputJson: { quote: 1 }, action: 'quote', guardrailStatus: 'allowed', guardrailReason: null,
      txId: '0x' + '31'.repeat(32), ts: 14,
    });
    await store.upsertDecision({
      id: 'd2', topicId: TOPICS.decisions, sequenceNumber: 6, agent: 'momentum.eth',
      inputsHash: '0x' + '23'.repeat(32), model: 'gemini', promptHash: '0x' + '24'.repeat(32),
      outputJson: {}, action: 'quote', guardrailStatus: 'blocked', guardrailReason: 'over cap',
      txId: null, ts: 15,
    });
    await store.upsertReputation({
      id: 'r1', topicId: TOPICS.reputation, sequenceNumber: 7, agent: 'momentum.eth',
      counterparty: '0xrealbuyer', score: 0.9, comment: 'ok', quoteTxId: '0x' + '41'.repeat(32),
      reasoningHash: '0x' + '51'.repeat(32), ts: 16,
    });
    await store.upsertEvolution({
      id: 'e1', topicId: TOPICS.evolution, sequenceNumber: 8, epochId: 'epoch-1', step: 1,
      action: 'speciate', agent: 'momentum.eth', parent: 'momentum.eth', child: 'child.eth',
      genomeDiffJson: { quotePriceUsdc: 2 }, txIdsJson: ['0x' + '61'.repeat(32)], ts: 17,
    });
    await store.upsertHookEvent({
      id: 'h1', chainId: 11155111, blockNumber: 500, txHash: '0x' + '71'.repeat(32), logIndex: 0,
      eventName: 'QuoteApplied', agentNode: '0x' + '01'.repeat(32), poolId: '0x' + '72'.repeat(32),
      signer: null, feePips: 3000, toxicityBps: '0', reason: null, recipient: null, currency: null,
      amount: null, ts: 18,
    });
    await store.upsertHookEvent({
      id: 'h2', chainId: 11155111, blockNumber: 501, txHash: '0x' + '73'.repeat(32), logIndex: 1,
      eventName: 'RebateAccrued', agentNode: '0x' + '01'.repeat(32), poolId: null, signer: null,
      feePips: null, toxicityBps: null, reason: null, recipient: '0xrecipient', currency: '0xusdc',
      amount: '5', ts: 19,
    });
    await store.upsertCcaAuction({
      childNode: '0x' + '02'.repeat(32), childEnsName: 'child.eth', shareToken: '0xshare',
      auctionAddress: '0xauction', currency: '0xusdc', clearingPrice: '100', currencyRaised: '250',
      isGraduated: true, finalized: true, poolId: '0x' + '74'.repeat(32), updatedAt: 20,
    });
    return store;
  }

  it('GET /health', async () => {
    const app = createIndexerApp({ store: await seeded(), builderControlledAddresses: [builder] });
    const res = await app.request('/health');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe('ok');
  });

  it('GET /v1/fleet excludes test traffic and builder counterparties', async () => {
    const app = createIndexerApp({ store: await seeded(), builderControlledAddresses: [builder] });
    const res = await app.request('/v1/fleet');
    expect(res.status).toBe(200);
    const body = await res.json();
    const momentum = body.agents.find((a: { ensName: string }) => a.ensName === 'momentum.eth');
    expect(momentum.pnl.revenue).toBe(100);
    expect(momentum.pnl.netPnl).toBe(95);
    expect(momentum.pnl.entryCount).toBe(2);
    expect(body.excludedTestCount).toBe(1);
    expect(body.excludedTestRevenue).toBe(50);
    expect(body.totals.excludedBuilderRevenue).toBe(70);
    expect(body.agents.find((a: { ensName: string }) => a.ensName === 'child.eth').parentEnsName).toBe('momentum.eth');
  });

  it('GET /v1/agents/:name returns profile, pnl, decisions, reputation and hook events', async () => {
    const app = createIndexerApp({ store: await seeded(), builderControlledAddresses: [builder] });
    const res = await app.request('/v1/agents/momentum.eth');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.profile.generation).toBe(0);
    expect(body.genome).toEqual({ id: 'momentum' });
    expect(body.pnl.live.revenue).toBe(100);
    expect(body.pnl.excludedTestRevenue).toBe(50);
    expect(body.pnl.excludedBuilderRevenue).toBe(70);
    expect(body.decisions).toHaveLength(2);
    expect(body.decisions.some((d: { guardrailStatus: string }) => d.guardrailStatus === 'blocked')).toBe(true);
    expect(body.reputation).toHaveLength(1);
    expect(body.hookEvents).toHaveLength(2);
    expect(body.pnlLedger.every((e: { links: { etherscanUrl: string | null } }) => e.links.etherscanUrl != null)).toBe(true);
  });

  it('GET /v1/agents/:name returns 404 for unknown agents', async () => {
    const app = createIndexerApp({ store: await seeded(), builderControlledAddresses: [builder] });
    const res = await app.request('/v1/agents/nobody.eth');
    expect(res.status).toBe(404);
  });

  it('GET /v1/pnl paginates and hides test traffic and builder counterparties by default', async () => {
    const app = createIndexerApp({ store: await seeded(), builderControlledAddresses: [builder] });
    const res = await app.request('/v1/pnl?agent=momentum.eth');
    const body = await res.json();
    // 4 entries seeded: 1 external revenue, 1 test revenue, 1 builder revenue, 1 inference cost.
    expect(body.excludedTestCount).toBe(1);
    expect(body.excludedBuilderCount).toBe(1);
    expect(body.total).toBe(2);
    expect(body.entries.every((e: { trafficSource: string }) => e.trafficSource === 'external')).toBe(true);
    expect(body.entries.every((e: { counterparty: string }) => e.counterparty !== builder)).toBe(true);
    const withTest = await (await app.request('/v1/pnl?agent=momentum.eth&includeTest=true')).json();
    expect(withTest.total).toBe(3);
    const page = await (await app.request('/v1/pnl?agent=momentum.eth&limit=2&offset=1')).json();
    expect(page.entries).toHaveLength(1);
  });

  it('GET /v1/decisions returns the audit log', async () => {
    const app = createIndexerApp({ store: await seeded(), builderControlledAddresses: [builder] });
    const body = await (await app.request('/v1/decisions?agent=momentum.eth')).json();
    expect(body.total).toBe(2);
    expect(body.decisions[0].guardrailStatus).toBeDefined();
  });

  it('GET /v1/hook-events filters by agent node', async () => {
    const app = createIndexerApp({ store: await seeded(), builderControlledAddresses: [builder] });
    const body = await (await app.request(`/v1/hook-events?agentNode=${'0x' + '01'.repeat(32)}`)).json();
    expect(body.total).toBe(2);
    expect(body.events.every((e: { eventName: string }) => ['QuoteApplied', 'RebateAccrued'].includes(e.eventName))).toBe(true);
  });

  it('GET /v1/evolution reports epochs, prunes, births and CCA auctions', async () => {
    const app = createIndexerApp({ store: await seeded(), builderControlledAddresses: [builder] });
    const body = await (await app.request('/v1/evolution')).json();
    expect(body.epochs[0].epochId).toBe('epoch-1');
    expect(body.epochs[0].births).toEqual(['child.eth']);
    expect(body.auctions[0].isGraduated).toBe(true);
    expect(body.epochs[0].books.excludedTestRevenue).toBe(50);
  });
});
