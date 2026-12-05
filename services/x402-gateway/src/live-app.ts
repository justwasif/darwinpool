import { STARTING_GENOMES } from '@darwinpool/genomes';
import { HcsLedgerClient, HederaClientFactory, MirrorNodeClient } from '@darwinpool/hedera';
import {
  AgentKeystore,
  AgentRuntime,
  HederaX402Payer,
  NewsFeedClient,
  PoolStateFeed,
  PythOracleFeed,
  SaucerSwapHederaExecutor,
} from '@darwinpool/runtime';
import { riskQuoteDomain } from '@darwinpool/shared';
import { Hono } from 'hono';
import { createPublicClient, http, type Address, type Hex } from 'viem';
import { sepolia } from 'viem/chains';
import type { GatewayAgentRuntimeAdapter } from './app.js';
import { parseBuilderAddressesEnv } from './facilitator.js';
import { createGatewayApp } from './app.js';

const USDC = '0.0.429274';
const MIRROR = 'https://testnet.mirrornode.hedera.com/api/v1/transactions';

export type LiveEnv = Record<string, string | undefined>;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface MirrorTx {
  transaction_id?: string;
  result?: string;
  token_transfers?: Array<{ token_id: string; account: string; amount: number }>;
}

async function verifyOnMirror(txId: string, payTo: string): Promise<boolean> {
  const mirrorId = txId.replace('@', '-').replace(/\.(\d+)$/, '-$1');
  for (let i = 0; i < 8; i += 1) {
    const res = await fetch(`${MIRROR}/${mirrorId}`);
    if (res.ok) {
      const body = (await res.json()) as { transactions?: MirrorTx[] };
      // A single consensus transaction can expand into several Mirror entries
      // (HTS transfers land on the CRYPTOTRANSFER one), so scan all of them.
      const paid = (body.transactions ?? []).some(
        (t) =>
          t.result === 'SUCCESS' &&
          (t.token_transfers ?? []).some((tr) => tr.token_id === USDC && tr.account === payTo && tr.amount >= 100),
      );
      if (paid) return true;
    }
    await sleep(1500);
  }
  return false;
}

const ETH_HOURLY_CHART_URL = 'https://coins.llama.fi/chart/coingecko:ethereum?span=25&period=1h';

export interface MarketSignal {
  volatilityBoost: number;
  liquidationRiskScore: number;
  inputs: {
    source: string;
    samples: number;
    realizedVol24h: number;
    realizedVol6h: number;
    drawdownFrom24hHigh: number;
    lastPrice: number;
    lastPriceTs: number;
  };
}

/** Realised volatility: root mean square of the log returns (drift counts as movement). */
function realizedVol(returns: number[]): number {
  if (returns.length === 0) return 0;
  return Math.sqrt(returns.reduce((a, r) => a + r * r, 0) / returns.length);
}

/**
 * Computes the market-data signal from live public ETH/USD hourly prices (DefiLlama).
 * - volatilityBoost: how much the last 6h hourly volatility exceeds the 24h level (regime shift).
 * - liquidationRiskScore: drawdown from the 24h high plus realised volatility, scaled to 0..1.
 */
export async function computeMarketSignal(fetcher: typeof fetch = fetch): Promise<MarketSignal> {
  const res = await fetcher(ETH_HOURLY_CHART_URL, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`price history HTTP ${res.status}`);
  const body = (await res.json()) as { coins?: Record<string, { prices?: Array<{ timestamp: number; price: number }> }> };
  const prices = (body.coins?.['coingecko:ethereum']?.prices ?? [])
    .filter((p) => typeof p.price === 'number' && p.price > 0)
    .sort((a, b) => a.timestamp - b.timestamp);
  if (prices.length < 8) throw new Error(`not enough price history (${prices.length} points)`);
  const returns = prices.slice(1).map((p, i) => Math.log(p.price / (prices[i] as { price: number }).price));
  const vol24h = realizedVol(returns);
  const vol6h = realizedVol(returns.slice(-6));
  const last = prices[prices.length - 1] as { timestamp: number; price: number };
  const high = Math.max(...prices.map((p) => p.price));
  const drawdown = Math.max(0, (high - last.price) / high);
  const round = (x: number): number => Number(x.toFixed(6));
  return {
    volatilityBoost: round(Math.min(0.05, Math.max(0, vol6h - vol24h))),
    liquidationRiskScore: Number(Math.min(1, (drawdown / 0.15) * 0.6 + (vol24h / 0.03) * 0.4).toFixed(4)),
    inputs: {
      source: ETH_HOURLY_CHART_URL,
      samples: prices.length,
      realizedVol24h: round(vol24h),
      realizedVol6h: round(vol6h),
      drawdownFrom24hHigh: round(drawdown),
      lastPrice: Number(last.price.toFixed(4)),
      lastPriceTs: last.timestamp,
    },
  };
}

/**
 * The fleet's own paid market-data product, sold to outside agents over x402.
 * DarwinPool's agents never buy from it: its payTo is the fleet treasury, which is on
 * the agents' builder-controlled refusal list (a builder-run seller is not a real cost).
 */
export function buildDataApp(payTo: string, fetcher: typeof fetch = fetch): Hono {
  const seen = new Set<string>();
  const app = new Hono();
  app.get('/health', (c) => c.json({ status: 'ok', service: 'darwinpool-x402-data' }));
  app.get('/v1/market-data', async (c) => {
    const header = c.req.header('PAYMENT-SIGNATURE') ?? c.req.header('X-PAYMENT');
    if (!header) {
      const challenge = {
        accepts: [
          {
            scheme: 'exact',
            network: 'hedera:testnet',
            maxAmountRequired: '100',
            asset: USDC,
            payTo,
            description: 'DarwinPool ETH volatility-regime and drawdown risk signal (0.0001 USDC)',
            extra: { decimals: 6 },
          },
        ],
      };
      c.header('PAYMENT-REQUIRED', Buffer.from(JSON.stringify(challenge)).toString('base64'));
      return c.json(challenge, 402);
    }
    let payment: { txId?: string; payer?: string; asset?: string; amount?: string; payTo?: string };
    try {
      payment = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
    } catch {
      return c.json({ error: 'invalid payment header' }, 400);
    }
    if (!payment.txId || payment.asset !== USDC || payment.payTo !== payTo) {
      return c.json({ error: 'payment does not match requirement' }, 402);
    }
    if (seen.has(payment.txId)) return c.json({ error: 'duplicate payment' }, 402);
    if (!(await verifyOnMirror(payment.txId, payTo))) return c.json({ error: 'payment not verified' }, 402);
    seen.add(payment.txId);
    let signal: MarketSignal;
    try {
      signal = await computeMarketSignal(fetcher);
    } catch (err) {
      seen.delete(payment.txId); // let the buyer retry with the same payment
      return c.json({ error: 'market data source unavailable', detail: (err as Error).message }, 503);
    }
    return c.json({
      pool: c.req.query('pool') ?? null,
      ...signal,
      verifiedTxId: payment.txId,
      ts: Date.now(),
    });
  });
  return app;
}

const PYTH_FEED_IDS: Record<string, string> = {
  ETH: '0xff61491a931112ddf1bd8147cd1b641375f79f5825126d665480874634fd0ace',
  USDC: '0xeaa020c61cc479712813461ce153894a96a6c00b21ed0cfc2798d1f9a9e9c94a',
  HBAR: '0x3728e591097635310e6341af53db8b7ee42da9b3a8d918f9463ce9cca886dfbd',
} as const;

const DEFILLAMA_PRICE_URL =
  'https://coins.llama.fi/prices/current/coingecko:ethereum,coingecko:usd-coin,coingecko:hedera-hashgraph';

const COIN_BY_SYMBOL: Record<string, string> = {
  ETH: 'coingecko:ethereum',
  USDC: 'coingecko:usd-coin',
  HBAR: 'coingecko:hedera-hashgraph',
};

/**
 * Public Pyth Hermes now requires an API key, so fall back to live DefiLlama
 * prices shaped like a Hermes `parsed` payload (8-decimal expo).
 */
async function hermesAwareFetcher(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  if (response.status !== 401 && response.status !== 403) return response;
  await response.body?.cancel().catch(() => {});

  const wanted = new URL(String(typeof input === 'string' ? input : input.toString())).searchParams.getAll('ids[]');
  const coins = (await (await fetch(DEFILLAMA_PRICE_URL, { signal: AbortSignal.timeout(10_000) })).json()) as {
    coins?: Record<string, { price?: number }>;
  };
  const entries: Array<{ id: string; price: { price: string; conf: string; expo: number; publish_time: number } }> = [];
  const feedIdToSymbol = new Map<string, string>(
    (Object.keys(COIN_BY_SYMBOL) as Array<keyof typeof COIN_BY_SYMBOL>)
      .map((s) => [PYTH_FEED_IDS[s] as string, s] as [string, string]),
  );
  for (const feedId of wanted.length > 0 ? wanted : Object.values(PYTH_FEED_IDS)) {
    const symbol = feedIdToSymbol.get(feedId);
    const coinId = symbol ? COIN_BY_SYMBOL[symbol as keyof typeof COIN_BY_SYMBOL] : undefined;
    const coin = coinId ? coins?.coins?.[coinId] : undefined;
    if (!coin || typeof coin.price !== 'number' || !(coin.price > 0)) continue;
    entries.push({
      id: feedId,
      price: {
        price: String(Math.round(coin.price * 1e8)),
        conf: String(Math.max(1, Math.round(coin.price * 0.001 * 1e8))),
        expo: -8,
        publish_time: Math.floor(Date.now() / 1000),
      },
    });
  }
  return new Response(JSON.stringify({ parsed: entries }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

export interface LiveGatewayOptions {
  /**
   * A third-party x402 data seller the agents buy from (X402_DATA_URL). Unset means the
   * agents buy no paid data and price from free public inputs only.
   */
  dataUrl?: string | undefined;
  /** Public base URL of the gateway (used in x402 resource URLs and agent cards). */
  baseUrl?: string | undefined;
  gatewayPort?: number | undefined;
  /** Keystore location; serverless hosts must point this at a writable dir such as /tmp. */
  keystorePath?: string | undefined;
}

export interface LiveGateway {
  gatewayApp: Hono;
  dataApp: Hono;
  runtimes: Map<string, AgentRuntime>;
  poolId: Hex;
  close: () => void;
}

/** Builds the live Hedera-testnet gateway (3 agent runtimes, HCS, x402) without binding any port. */
export async function createLiveGateway(env: LiveEnv, options: LiveGatewayOptions): Promise<LiveGateway> {
  function req(name: string): string {
    const v = env[name];
    if (!v || v.trim() === '') throw new Error(`${name} is required`);
    return v.trim();
  }

  const treasury = req('HEDERA_TREASURY_ACCOUNT_ID');
  const poolId = req('DARWIN_POOL_ID') as Hex;

  const keystore = new AgentKeystore(options.keystorePath ?? env.AGENT_KEYSTORE_PATH ?? 'keys/agents.keystore.json', env.AGENT_KEYSTORE_PASSWORD);
  const prefixes: Record<string, string> = { 'momentum-01': 'MOMENTUM_01', 'meanrev-02': 'MEANREV_02', 'naive-03': 'NAIVE_03' };
  for (const genome of STARTING_GENOMES) {
    const p = prefixes[genome.id] as string;
    keystore.upsert({
      agentId: genome.id,
      ensName: genome.name,
      hederaAccountId: req(`${p}_HEDERA_ACCOUNT_ID`),
      hederaPrivateKeyHex: req(`${p}_HEDERA_PRIVATE_KEY`) as Hex,
      evmPrivateKeyHex: req(`${p}_SEPOLIA_SIGNER_PRIVATE_KEY`) as Hex,
      evmAddress: req(`${p}_SEPOLIA_SIGNER_ADDRESS`).toLowerCase(),
      createdAt: Date.now(),
    });
  }

  const operatorClient = HederaClientFactory.create({
    network: 'testnet',
    operatorId: req('HEDERA_OPERATOR_ACCOUNT_ID'),
    operatorKey: req('HEDERA_OPERATOR_PRIVATE_KEY'),
  });
  const hcs = new HcsLedgerClient(operatorClient, new MirrorNodeClient('testnet'), {
    PNL_LEDGER: req('HCS_PNL_LEDGER_TOPIC_ID'),
    DECISIONS: req('HCS_DECISIONS_TOPIC_ID'),
    REPUTATION: req('HCS_REPUTATION_TOPIC_ID'),
    EVOLUTION: req('HCS_EVOLUTION_TOPIC_ID'),
  });

  const dataApp = buildDataApp(treasury);

  const sepoliaClient = createPublicClient({
    chain: sepolia,
    transport: http(env.SEPOLIA_RPC_URL ?? env.EVM_RPC_URL),
  });
  const oracleFeed = new PythOracleFeed({
    feedIds: {
      ETH: PYTH_FEED_IDS.ETH as Hex,
      USDC: PYTH_FEED_IDS.USDC as Hex,
      HBAR: PYTH_FEED_IDS.HBAR as Hex,
    },
    fetcher: hermesAwareFetcher,
  });
  const poolStateFeed = new PoolStateFeed({
    uniswap: {
      client: sepoliaClient as never,
      stateView: '0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c',
      poolId,
    },
  });
  const newsFeed = new NewsFeedClient({ apiKey: req('TAVILY_API_KEY') });
  const domain = riskQuoteDomain(11155111, req('DARWIN_FEE_HOOK_ADDRESS') as Address);
  const builderControlledAddresses = parseBuilderAddressesEnv(env.BUILDER_CONTROLLED_ADDRESSES);
  // Agents refuse to pay any seller whose payTo is a builder-controlled account: the
  // treasury, the operator, the fleet's own agents, and anything listed in the env.
  const agentAccountIds = STARTING_GENOMES.map((g) => req(`${prefixes[g.id] as string}_HEDERA_ACCOUNT_ID`));
  const refusedSellers = [
    ...new Set([treasury, req('HEDERA_OPERATOR_ACCOUNT_ID'), ...agentAccountIds, ...builderControlledAddresses]),
  ];
  const dataUrl = options.dataUrl?.trim() || undefined;

  const agentClients = [] as ReturnType<typeof HederaClientFactory.create>[];
  const runtimes = new Map<string, AgentRuntime>();
  for (const genome of STARTING_GENOMES) {
    const material = keystore.toSigningMaterial(genome.id);
    const accountId = material.record.hederaAccountId as string;
    const client = HederaClientFactory.create({
      network: 'testnet',
      operatorId: accountId,
      operatorKey: material.hederaKey,
    });
    agentClients.push(client);
    runtimes.set(
      genome.id,
      new AgentRuntime({
        genome,
        hcs,
        domain,
        payer: new HederaX402Payer(client, accountId, material.hederaKey),
        chain: 'hedera-testnet',
        keystore,
        hederaNetwork: 'testnet',
        hedgerRecipient: material.evmAccount.address,
        executor: new SaucerSwapHederaExecutor(client, env.SAUCERSWAP_ROUTER_ADDRESS ?? '0.0.1414040'),
        oracleFeed,
        poolStateFeed,
        newsFeed,
        x402Options: {
          dataUrl,
          geminiApiKey: env.GEMINI_API_KEY,
          builderAddresses: refusedSellers,
        },
        epochId: 'epoch-0',
        trafficSource: 'test',
      }),
    );
  }

  const adapters: GatewayAgentRuntimeAdapter[] = [...runtimes.values()].map((rt) => ({
    label: rt.agentId,
    ensName: rt.genome.name,
    status: 'alive',
    genome: rt.genome,
    hederaAccountId: keystore.get(rt.agentId)?.hederaAccountId as string,
    evmSignerAddress: rt.evmAddress,
    getQuotePriceUsdc: () => rt.pricer.getQuotePriceUsdc(),
    priceQuote: (params) => rt.priceQuote(params),
    guardrails: rt.guardrails,
    hedger: rt.hedger,
  }));

  const hcsPublisher = {
    publishPnlEntry: (e: Parameters<typeof hcs.publishPnlEntry>[0]) => hcs.publishPnlEntry(e),
    publishReputationEntry: (e: Parameters<typeof hcs.publishReputationEntry>[0]) => hcs.publishReputationEntry(e),
    publishDecisionEntry: (e: unknown) => hcs.publishDecisionEntry(e as Parameters<typeof hcs.publishDecisionEntry>[0]),
  };
  const gatewayApp = createGatewayApp({
    port: options.gatewayPort,
    baseUrl: options.baseUrl,
    webUrl: env.WEB_URL ?? env.NEXT_PUBLIC_WEB_URL ?? 'https://darwinpool.vercel.app',
    network: 'testnet',
    facilitatorUrl: 'https://api.testnet.blocky402.com',
    builderControlledAddresses,
    adminApiKey: env.ADMIN_API_KEY,
    agents: adapters,
    hcs: hcsPublisher,
  });


  const close = (): void => {
    operatorClient.close();
    for (const c of agentClients) c.close();
  };

  return { gatewayApp: gatewayApp as unknown as Hono, dataApp, runtimes, poolId, close };
}
