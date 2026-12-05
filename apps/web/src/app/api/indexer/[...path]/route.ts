import { NextResponse } from 'next/server';
import { createPublicClient, http, namehash, parseAbi, zeroAddress, type Address, type Hex } from 'viem';
import { sepolia } from 'viem/chains';

export const dynamic = 'force-dynamic';

const MIRROR = 'https://testnet.mirrornode.hedera.com/api/v1';

const TOPICS = {
  PNL_LEDGER: process.env.HCS_PNL_LEDGER_TOPIC_ID || '0.0.11739004',
  DECISIONS: process.env.HCS_DECISIONS_TOPIC_ID || '0.0.11739005',
  REPUTATION: process.env.HCS_REPUTATION_TOPIC_ID || '0.0.11739006',
  EVOLUTION: process.env.HCS_EVOLUTION_TOPIC_ID || '0.0.11739007',
};

const FLEET_CONTROLLER = (process.env.FLEET_CONTROLLER_ADDRESS ||
  '0x86DE9Fc1e27Aa236AAA2B61A80C8137618C1ae0F') as Address;
const ENS_RESOLVER = (process.env.ENS_RESOLVER_ADDRESS ||
  '0xeD1E52cbA8dB42E1dDe02C7CE20E4fBc1272a380') as Address;

const CONTROLLER_ABI = parseAbi([
  'function agents(bytes32 node) view returns (address signer, uint32 generation, bytes32 parentNode, uint8 status, address rebateRecipient)',
]);
const RESOLVER_ABI = parseAbi(['function text(bytes32 node, string key) view returns (string)']);

const STARTING_AGENTS = [
  { ensName: 'momentum-01.fleet.darwinpool.eth', erc8004Id: '314', hederaAccountId: '0.0.11739009' },
  { ensName: 'meanrev-02.fleet.darwinpool.eth', erc8004Id: '315', hederaAccountId: '0.0.11739010' },
  { ensName: 'naive-03.fleet.darwinpool.eth', erc8004Id: '316', hederaAccountId: '0.0.11739011' },
];

type Msg = Record<string, unknown> & { _seq: number; _ts: string };

async function readTopic(topicId: string): Promise<Msg[]> {
  try {
    const res = await fetch(`${MIRROR}/topics/${topicId}/messages?limit=100`, { cache: 'no-store' });
    if (!res.ok) return [];
    const body = (await res.json()) as {
      messages?: Array<{ message: string; sequence_number: number; consensus_timestamp: string }>;
    };
    const out: Msg[] = [];
    for (const m of body.messages ?? []) {
      try {
        const parsed = JSON.parse(Buffer.from(m.message, 'base64').toString('utf8'));
        if (parsed && typeof parsed === 'object') {
          out.push({ ...parsed, _seq: m.sequence_number, _ts: m.consensus_timestamp });
        }
      } catch {
        // skip non-JSON message
      }
    }
    return out;
  } catch {
    return [];
  }
}

function getClient() {
  const rpc = process.env.SEPOLIA_RPC_URL || process.env.ENS_V2_RPC_URL || process.env.EVM_RPC_URL;
  if (!rpc) return null;
  return createPublicClient({ chain: sepolia, transport: http(rpc, { timeout: 8_000 }) });
}

const num = (v: unknown): number => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

function msgAgent(m: Msg): string {
  return String(m.agent ?? m.agentEnsName ?? m.ensName ?? '').toLowerCase();
}

function isExcluded(m: Msg): { test: boolean; builder: boolean } {
  const src = String(m.trafficSource ?? m.trafficClass ?? '').toLowerCase();
  const cp = String(m.counterparty ?? '').toLowerCase();
  return { test: src === 'test', builder: src === 'builder' || cp === 'builder' || cp.startsWith('builder') };
}

// Ledger messages carry { kind: 'revenue'|'cost', category, amount }. Split into per-bucket figures.
function buckets(m: Msg) {
  const amount = num(m.amount);
  const kind = String(m.kind ?? '');
  const cat = String(m.category ?? '');
  const out = { revenue: 0, inferenceCost: 0, dataCost: 0, gasCost: 0, hedgeLoss: 0 };
  if (kind === 'revenue') {
    if (cat === 'hedgePnL') out.hedgeLoss = -amount;
    else out.revenue = amount;
  } else if (kind === 'cost') {
    if (cat === 'inference') out.inferenceCost = amount;
    else if (cat === 'data') out.dataCost = amount;
    else if (cat === 'gas') out.gasCost = amount;
    else if (cat === 'hedge') out.hedgeLoss = amount;
  }
  return out;
}

function normalizeLedger(m: Msg) {
  return {
    ...m,
    id: String(m.txId ?? m._seq),
    timestamp: m.ts ?? m._ts,
    trafficClass: String(m.trafficSource ?? 'external'),
    hcsSequenceNumber: m._seq,
    ...buckets(m),
  };
}

function normalizeDecision(m: Msg) {
  const out = (m.output ?? {}) as Record<string, unknown>;
  return {
    ...m,
    id: String(m._seq),
    timestamp: m.ts ?? m._ts,
    proposedFeeBps: out.recommendedFeePips !== undefined ? num(out.recommendedFeePips) / 100 : undefined,
    rationale: m.action ? `${m.action} (${m.model ?? 'model'})` : undefined,
    guardrailStatus: String(m.guardrailStatus ?? 'passed'),
    hcsSequenceNumber: m._seq,
  };
}

function summarize(entries: Msg[], agentName: string) {
  let revenue = 0, inferenceCost = 0, dataCost = 0, gasCost = 0, hedgeLoss = 0;
  let entryCount = 0, excludedTestCount = 0, excludedTestRevenue = 0;
  let excludedBuilderCount = 0, excludedBuilderRevenue = 0;
  for (const m of entries) {
    if (msgAgent(m) !== agentName) continue;
    const ex = isExcluded(m);
    const b = buckets(m);
    if (ex.test) {
      excludedTestCount++;
      excludedTestRevenue += b.revenue;
      continue;
    }
    if (ex.builder) {
      excludedBuilderCount++;
      excludedBuilderRevenue += b.revenue;
      continue;
    }
    entryCount++;
    revenue += b.revenue;
    inferenceCost += b.inferenceCost;
    dataCost += b.dataCost;
    gasCost += b.gasCost;
    hedgeLoss += b.hedgeLoss;
  }
  const netPnl = revenue - inferenceCost - dataCost - gasCost - hedgeLoss;
  return {
    revenue, inferenceCost, dataCost, gasCost, hedgeLoss, netPnl,
    entryCount, excludedTestCount, excludedTestRevenue, excludedBuilderCount, excludedBuilderRevenue,
  };
}

async function liveAgent(meta: (typeof STARTING_AGENTS)[number]) {
  const node = namehash(meta.ensName) as Hex;
  const client = getClient();
  let signerAddress: string = zeroAddress;
  let generation = 0;
  let status = 'unknown';
  const records: Record<string, string> = {};
  if (client) {
    const [tuple, ...texts] = await Promise.allSettled([
      client.readContract({ address: FLEET_CONTROLLER, abi: CONTROLLER_ABI, functionName: 'agents', args: [node] }),
      ...['darwinpool.status', 'agent-uaid', 'darwinpool.genome', 'darwinpool.parent', 'darwinpool.generation'].map(
        async (key) => [
          key,
          await client.readContract({ address: ENS_RESOLVER, abi: RESOLVER_ABI, functionName: 'text', args: [node, key] }),
        ] as const,
      ),
    ]);
    if (tuple.status === 'fulfilled') {
      signerAddress = tuple.value[0];
      generation = Number(tuple.value[1]);
      status = tuple.value[3] === 1 ? 'alive' : tuple.value[3] === 2 ? 'pruned' : 'unknown';
    }
    for (const t of texts) {
      if (t.status === 'fulfilled' && t.value[1]) records[t.value[0]] = t.value[1];
    }
  }
  if (records['darwinpool.status']) status = records['darwinpool.status'];
  if (records['darwinpool.generation']) generation = num(records['darwinpool.generation']);
  let genome: Record<string, unknown> = {};
  try {
    if (records['darwinpool.genome']) genome = JSON.parse(records['darwinpool.genome']);
  } catch {
    genome = {};
  }
  const label = meta.ensName.split('.')[0];
  return {
    agent: {
      ensName: meta.ensName,
      node,
      label,
      parentEnsName: records['darwinpool.parent'] || null,
      generation,
      status,
      signerAddress,
      hederaAccountId: meta.hederaAccountId,
      erc8004Id: meta.erc8004Id,
      hcs14Uaid: records['agent-uaid'] ?? '',
      genome,
    },
    records,
  };
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const { path } = await params;
  const route = '/' + path.map((p) => decodeURIComponent(p)).join('/');

  if (route === '/health') {
    return NextResponse.json({
      status: 'ok',
      service: 'darwinpool-live-vercel',
      network: 'Sepolia + Hedera Testnet',
      hederaNetwork: 'testnet',
      chainId: 11155111,
      ts: Date.now(),
    });
  }

  if (route === '/v1/fleet') {
    const [ledger, live] = await Promise.all([
      readTopic(TOPICS.PNL_LEDGER),
      Promise.all(STARTING_AGENTS.map(liveAgent)),
    ]);
    const agents = live.map((l) => ({ ...l.agent, pnl: summarize(ledger, l.agent.ensName) }));
    return NextResponse.json({
      network: { hedera: 'testnet', evm: 'sepolia' },
      count: agents.length,
      agents,
    });
  }

  if (route.startsWith('/v1/agents/')) {
    const name = route.slice('/v1/agents/'.length).toLowerCase();
    const meta = STARTING_AGENTS.find((a) => a.ensName === name);
    if (!meta) return NextResponse.json({ error: `Unknown agent ${name}` }, { status: 404 });
    const [live, ledger, decisions, reputation] = await Promise.all([
      liveAgent(meta),
      readTopic(TOPICS.PNL_LEDGER),
      readTopic(TOPICS.DECISIONS),
      readTopic(TOPICS.REPUTATION),
    ]);
    const mine = <T extends Msg>(arr: T[]) => arr.filter((m) => msgAgent(m) === name);
    const pnl = summarize(ledger, name);
    return NextResponse.json({
      agent: { ...live.agent, pnl },
      pnl,
      pnlEntries: mine(ledger).map(normalizeLedger),
      decisions: mine(decisions).map(normalizeDecision),
      reputation: reputation.filter((m) => !msgAgent(m) || msgAgent(m) === name),
      hookEvents: [],
      ensRecords: live.records,
    });
  }

  if (route === '/v1/evolution') {
    const msgs = await readTopic(TOPICS.EVOLUTION);
    const events = msgs.map((m) => ({
      ...m,
      id: String(m._seq),
      type: String(m.type ?? m.action ?? 'unknown'),
      agentEnsName: String(m.agentEnsName ?? m.agent ?? ''),
      timestamp: m.ts ?? m._ts,
    }));
    const epochs = msgs
      .filter((m) => m.action === 'epoch_closed' || m.totalAgents !== undefined)
      .map((m) => ({
        epochId: m.epochId,
        closedAt: m.ts ?? m._ts,
        totalAgents: num(m.totalAgents),
        survivorCount: num(m.survivorCount),
        prunedAgents: Array.isArray(m.prunedAgents) ? m.prunedAgents : [],
        spawnedAgents: Array.isArray(m.spawnedAgents) ? m.spawnedAgents : [],
        txHashes: Array.isArray(m.txIds) ? m.txIds : [],
        hcsSequenceNumber: m._seq,
      }));
    return NextResponse.json({ epochs, events, auctions: [] });
  }

  if (route === '/v1/hook-events') {
    return NextResponse.json({ events: [] });
  }

  if (route === '/v1/pnl') {
    const entries = (await readTopic(TOPICS.PNL_LEDGER)).map(normalizeLedger);
    return NextResponse.json({ entries });
  }

  if (route === '/v1/decisions') {
    const entries = (await readTopic(TOPICS.DECISIONS)).map(normalizeDecision);
    return NextResponse.json({ decisions: entries });
  }

  return NextResponse.json({ error: `Not found: ${route}` }, { status: 404 });
}
