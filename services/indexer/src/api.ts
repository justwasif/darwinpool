import { computeEpochBooks, etherscanUrl, hashscanUrl } from '@darwinpool/shared';
import type { PnlLedgerEntry } from '@darwinpool/shared';
import { cors } from 'hono/cors';
import { Hono } from 'hono';
import type {
  AgentRow,
  DecisionRow,
  EvolutionRow,
  HookEventRow,
  IndexerStore,
  PnlEventRow,
  ReputationRow,
} from './db.js';

export interface IndexerNetwork {
  hedera: 'testnet' | 'mainnet';
  evm: 'sepolia' | 'mainnet';
}

export interface IndexerAppOptions {
  store: IndexerStore;
  builderControlledAddresses?: readonly string[];
  network?: IndexerNetwork;
  defaultAsset?: string;
  capitalAllocated?: number;
}

export interface PnlBreakdown {
  revenue: number;
  inferenceCost: number;
  dataCost: number;
  gasCost: number;
  hedgeLoss: number;
  netPnl: number;
  entryCount: number;
  excludedTestCount: number;
  excludedTestRevenue: number;
  excludedBuilderCount: number;
  excludedBuilderRevenue: number;
}

export interface TxLinks {
  txId: string;
  hashscanUrl: string | null;
  etherscanUrl: string | null;
}

const DEFAULT_NETWORK: IndexerNetwork = { hedera: 'testnet', evm: 'sepolia' };

function emptyBreakdown(): PnlBreakdown {
  return {
    revenue: 0,
    inferenceCost: 0,
    dataCost: 0,
    gasCost: 0,
    hedgeLoss: 0,
    netPnl: 0,
    entryCount: 0,
    excludedTestCount: 0,
    excludedTestRevenue: 0,
    excludedBuilderCount: 0,
    excludedBuilderRevenue: 0,
  };
}

/**
 * Strictly excludes test traffic and builder-controlled counterparties from the
 * judge-visible P&L. Excluded amounts are reported separately for transparency.
 */
export function aggregatePnl(entries: readonly PnlEventRow[], builderAddresses: readonly string[]): PnlBreakdown {
  const builders = new Set(builderAddresses.map((a) => a.toLowerCase()));
  const out = emptyBreakdown();
  for (const e of entries) {
    if (e.trafficSource === 'test') {
      out.excludedTestCount += 1;
      if (e.kind === 'revenue') out.excludedTestRevenue += e.amount;
      continue;
    }
    if (builders.has(e.counterparty.toLowerCase())) {
      out.excludedBuilderCount += 1;
      if (e.kind === 'revenue') out.excludedBuilderRevenue += e.amount;
      continue;
    }
    out.entryCount += 1;
    if (e.kind === 'revenue') {
      out.revenue += e.amount;
      continue;
    }
    if (e.category === 'inference') out.inferenceCost += e.amount;
    else if (e.category === 'data') out.dataCost += e.amount;
    else if (e.category === 'gas') out.gasCost += e.amount;
    else out.hedgeLoss += e.amount;
  }
  out.netPnl = out.revenue - out.inferenceCost - out.dataCost - out.gasCost - out.hedgeLoss;
  return out;
}

function isEvmTx(txId: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(txId);
}

function txLinks(txId: string | null | undefined, network: IndexerNetwork): TxLinks | null {
  if (!txId) return null;
  if (isEvmTx(txId)) {
    return { txId, hashscanUrl: null, etherscanUrl: etherscanUrl(network.evm, 'tx', txId) };
  }
  return { txId, hashscanUrl: hashscanUrl(network.hedera, 'transaction', txId), etherscanUrl: null };
}

function parseLimit(value: string | undefined, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), 1000);
}

function parseOffset(value: string | undefined): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

export function createIndexerApp(options: IndexerAppOptions): Hono {
  const store = options.store;
  const network = options.network ?? DEFAULT_NETWORK;
  const builders = options.builderControlledAddresses ?? [];
  const defaultAsset = options.defaultAsset ?? 'USDC';
  const capitalAllocated = options.capitalAllocated ?? 1;

  const app = new Hono();

  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (!origin) return origin;
        if (origin === 'http://localhost:3410' || origin === 'http://127.0.0.1:3410') return origin;
        if (origin.endsWith('.vercel.app')) return origin;
        return null;
      },
      allowMethods: ['GET', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
      maxAge: 86400,
    }),
  );

  app.get('/health', (c) =>
    c.json({
      status: 'ok',
      service: 'darwinpool-indexer',
      network,
      ts: Date.now(),
    }),
  );

  app.get('/v1/fleet', async (c) => {
    const [agents, pnlEvents] = await Promise.all([store.listAgents(), store.listPnlEvents({})]);
    const byAgent = new Map<string, PnlEventRow[]>();
    for (const e of pnlEvents) {
      const list = byAgent.get(e.agent);
      if (list) list.push(e);
      else byAgent.set(e.agent, [e]);
    }
    const known = new Set(agents.map((a) => a.ensName));
    for (const name of byAgent.keys()) {
      if (!known.has(name)) {
        agents.push({
          ensName: name,
          node: null,
          label: null,
          parentEnsName: null,
          generation: 0,
          status: 'unknown',
          signerAddress: null,
          hederaAccountId: null,
          erc8004Id: null,
          hcs14Uaid: null,
          genomeJson: null,
          updatedAt: 0,
        });
      }
    }
    const totals = aggregatePnl(pnlEvents, builders);
    const nodes = agents.map((a) => {
      const breakdown = aggregatePnl(byAgent.get(a.ensName) ?? [], builders);
      const children = agents.filter((c2) => c2.parentEnsName === a.ensName).map((c2) => c2.ensName);
      return {
        ensName: a.ensName,
        node: a.node,
        label: a.label,
        parentEnsName: a.parentEnsName,
        generation: a.generation,
        status: a.status,
        children,
        pnl: breakdown,
        hashscanUrl: hashscanUrl(network.hedera, 'account', a.ensName),
      };
    });
    return c.json({
      network,
      count: nodes.length,
      agents: nodes,
      totals,
      excludedTestCount: totals.excludedTestCount,
      excludedTestRevenue: totals.excludedTestRevenue,
      excludedBuilderCount: totals.excludedBuilderCount,
      excludedBuilderRevenue: totals.excludedBuilderRevenue,
    });
  });

  app.get('/v1/agents/:name', async (c) => {
    const name = c.req.param('name');
    const agent = await store.getAgent(name);
    const [pnlEvents, decisions, reputation, hookEvents, evolution] = await Promise.all([
      store.listPnlEvents({ agent: name }),
      store.listDecisions({ agent: name }),
      store.listReputation({ agent: name }),
      store.listHookEvents({ agentNode: agent?.node ?? undefined }),
      store.listEvolution(),
    ]);
    if (!agent && pnlEvents.length === 0 && decisions.length === 0) {
      return c.json({ error: 'agent not found', name }, 404);
    }
    const breakdown = aggregatePnl(pnlEvents, builders);
    const pnlWithLinks = pnlEvents.map((e) => ({
      ...e,
      links: txLinks(e.txId, network),
    }));
    return c.json({
      profile: agent,
      genome: agent?.genomeJson ?? null,
      pnl: {
        live: breakdown,
        excludedTestCount: breakdown.excludedTestCount,
        excludedTestRevenue: breakdown.excludedTestRevenue,
        excludedBuilderCount: breakdown.excludedBuilderCount,
        excludedBuilderRevenue: breakdown.excludedBuilderRevenue,
      },
      pnlLedger: pnlWithLinks,
      decisions: decisions.map((d) => ({ ...d, links: txLinks(d.txId, network) })),
      reputation: reputation.map((r) => ({ ...r, links: txLinks(r.quoteTxId, network) })),
      hookEvents: hookEvents.map((h) => ({ ...h, links: txLinks(h.txHash, network) })),
      evolution: evolution.filter((e) => e.agent === name || e.parent === name || e.child === name),
      links: {
        hashscanAccount: hashscanUrl(network.hedera, 'account', name),
      },
    });
  });

  app.get('/v1/pnl', async (c) => {
    const agent = c.req.query('agent');
    const epochId = c.req.query('epochId');
    const includeTest = c.req.query('includeTest') === 'true';
    const limit = parseLimit(c.req.query('limit'), 50);
    const offset = parseOffset(c.req.query('offset'));
    const all = await store.listPnlEvents({ agent, epochId });
    const builderSet = new Set(builders.map((a) => a.toLowerCase()));
    const excludedTest = all.filter((e) => e.trafficSource === 'test');
    const excludedBuilder = all.filter((e) => e.trafficSource !== 'test' && builderSet.has(e.counterparty.toLowerCase()));
    const visible = all.filter((e) => {
      if (e.trafficSource === 'test') return includeTest;
      if (builderSet.has(e.counterparty.toLowerCase())) return false;
      return true;
    });
    const page = visible.slice(offset, offset + limit);
    return c.json({
      count: page.length,
      total: visible.length,
      offset,
      limit,
      includeTest,
      excludedTestCount: excludedTest.length,
      excludedTestRevenue: excludedTest.reduce((sum, e) => (e.kind === 'revenue' ? sum + e.amount : sum), 0),
      excludedBuilderCount: excludedBuilder.length,
      excludedBuilderRevenue: excludedBuilder.reduce((sum, e) => (e.kind === 'revenue' ? sum + e.amount : sum), 0),
      entries: page.map((e) => ({ ...e, links: txLinks(e.txId, network) })),
    });
  });

  app.get('/v1/decisions', async (c) => {
    const agent = c.req.query('agent');
    const limit = parseLimit(c.req.query('limit'), 50);
    const offset = parseOffset(c.req.query('offset'));
    const all = await store.listDecisions({ agent });
    const page = all.slice(offset, offset + limit);
    return c.json({
      count: page.length,
      total: all.length,
      offset,
      limit,
      decisions: page.map((d) => ({ ...d, links: txLinks(d.txId, network) })),
    });
  });

  app.get('/v1/reputation', async (c) => {
    const agent = c.req.query('agent');
    const all = await store.listReputation({ agent });
    return c.json({ count: all.length, entries: all });
  });

  app.get('/v1/hook-events', async (c) => {
    const agentNode = c.req.query('agentNode');
    const limit = parseLimit(c.req.query('limit'), 50);
    const offset = parseOffset(c.req.query('offset'));
    const all = await store.listHookEvents({ agentNode });
    const page = all.slice(offset, offset + limit);
    return c.json({
      count: page.length,
      total: all.length,
      offset,
      limit,
      events: page.map((h) => ({ ...h, links: txLinks(h.txHash, network) })),
    });
  });

  app.get('/v1/evolution', async (c) => {
    const [evolution, auctions, pnlEvents] = await Promise.all([
      store.listEvolution(),
      store.listCcaAuctions(),
      store.listPnlEvents({}),
    ]);
    const epochs = new Map<string, EvolutionRow[]>();
    for (const e of evolution) {
      const list = epochs.get(e.epochId);
      if (list) list.push(e);
      else epochs.set(e.epochId, [e]);
    }
    const epochSummaries = [...epochs.entries()].map(([epochId, entries]) => {
      const epochPnl = pnlEvents.filter((e) => e.epochId === epochId);
      const assets = new Set(epochPnl.map((e) => e.asset));
      let books: ReturnType<typeof computeEpochBooks> | null = null;
      const asset = assets.size === 1 ? [...assets][0] : undefined;
      if (asset != null) {
        try {
          books = computeEpochBooks(
            epochPnl.map((e) => ({
              version: 1 as const,
              agent: e.agent,
              kind: e.kind as 'revenue' | 'cost',
              category: e.category as PnlLedgerEntry['category'],
              amount: e.amount,
              asset: e.asset,
              counterparty: e.counterparty,
              txId: e.txId,
              chain: e.chain,
              trafficSource: e.trafficSource as 'external' | 'test',
              epochId: e.epochId ?? undefined,
              ts: e.ts,
            })),
            { capitalAllocated, builderControlledAddresses: builders, asset, epochId },
          );
        } catch {
          books = null;
        }
      }
      return {
        epochId,
        stepCount: entries.length,
        actions: entries.map((e) => e.action),
        prunes: entries.filter((e) => e.action === 'prune').map((e) => e.child ?? e.agent ?? null),
        births: entries.filter((e) => e.action === 'speciate').map((e) => e.child ?? null),
        genomeDiffs: entries
          .filter((e) => e.genomeDiffJson != null)
          .map((e) => ({ child: e.child, parent: e.parent, diff: e.genomeDiffJson })),
        books,
        assets: [...assets],
      };
    });
    return c.json({
      count: evolution.length,
      epochs: epochSummaries,
      events: evolution.map((e) => ({ ...e, links: txLinks(e.txIdsJson[0], network) })),
      auctions,
    });
  });

  return app;
}

export type { AgentRow, DecisionRow, EvolutionRow, HookEventRow, ReputationRow };
