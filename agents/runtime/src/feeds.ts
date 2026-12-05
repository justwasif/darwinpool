import { parseAbi, type Address, type Hex } from 'viem';
import type { PublicClient } from 'viem';
import { z } from 'zod';

export const PYTH_HERMES_LATEST_URL = 'https://hermes.pyth.network/v2/updates/price/latest';
export const TAVILY_SEARCH_URL = 'https://api.tavily.com/search';

export class StaleOracleError extends Error {
  override name = 'StaleOracleError';
}
export class OracleConfidenceError extends Error {
  override name = 'OracleConfidenceError';
}

const PythResponseSchema = z.object({
  parsed: z.array(z.object({
    id: z.string(),
    price: z.object({ price: z.string(), conf: z.string(), expo: z.number().int(), publish_time: z.number().int() }),
  })),
});

export interface OraclePrice { symbol: string; price: number; confidence: number; publishTime: number }
export interface OracleSnapshot { prices: Record<string, OraclePrice>; fetchedAt: number }

export interface PythOracleFeedOptions {
  feedIds: Record<string, Hex>;
  maxAgeSeconds?: number;
  maxConfidenceRatio?: number;
  fetcher?: typeof fetch;
  now?: () => number;
  url?: string;
}

export class PythOracleFeed {
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly url: string;
  private readonly maxAgeSeconds: number;
  private readonly maxConfidenceRatio: number;

  constructor(private readonly options: PythOracleFeedOptions) {
    if (Object.keys(options.feedIds).length === 0) throw new Error('At least one Pyth feed id is required');
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? Date.now;
    this.url = options.url ?? PYTH_HERMES_LATEST_URL;
    this.maxAgeSeconds = options.maxAgeSeconds ?? 60;
    this.maxConfidenceRatio = options.maxConfidenceRatio ?? 0.01;
  }

  async snapshot(): Promise<OracleSnapshot> {
    const symbols = Object.keys(this.options.feedIds);
    const url = new URL(this.url);
    for (const symbol of symbols) url.searchParams.append('ids[]', this.options.feedIds[symbol]!);
    url.searchParams.set('parsed', 'true');
    const response = await this.fetcher(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error(`Pyth Hermes HTTP ${response.status}`);
    const body = PythResponseSchema.parse(await response.json());
    const byId = new Map(body.parsed.map((p) => [`0x${p.id.replace(/^0x/i, '').toLowerCase()}`, p.price]));
    const now = this.now();
    const prices: Record<string, OraclePrice> = {};
    for (const symbol of symbols) {
      const raw = byId.get(this.options.feedIds[symbol]!.toLowerCase());
      if (!raw) throw new Error(`Pyth returned no price for ${symbol}`);
      const age = now / 1000 - raw.publish_time;
      if (age > this.maxAgeSeconds) throw new StaleOracleError(`${symbol} is ${Math.round(age)}s old (max ${this.maxAgeSeconds}s)`);
      const scale = 10 ** raw.expo;
      const price = Number(raw.price) * scale;
      const confidence = Number(raw.conf) * scale;
      if (!(price > 0)) throw new Error(`Pyth price for ${symbol} is not positive`);
      if (confidence / price > this.maxConfidenceRatio) {
        throw new OracleConfidenceError(`${symbol} confidence ${(confidence / price * 100).toFixed(3)}% exceeds ${this.maxConfidenceRatio * 100}%`);
      }
      prices[symbol] = { symbol, price, confidence, publishTime: raw.publish_time };
    }
    return { prices, fetchedAt: now };
  }
}

export const uniswapStateViewAbi = parseAbi([
  'function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)',
  'function getLiquidity(bytes32 poolId) view returns (uint128)',
]);

export const saucerSwapQuoterAbi = parseAbi([
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) view returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)',
]);

export interface SwapFlowSample { amount0: bigint; amount1: bigint; ts: number }
export interface SwapFlowSource { recentSwaps(): Promise<readonly SwapFlowSample[]> }

export function orderFlowImbalance(swaps: readonly SwapFlowSample[], now: number, windowMs = 3_600_000): number {
  let buy = 0;
  let sell = 0;
  for (const swap of swaps) {
    if (now - swap.ts > windowMs || now < swap.ts) continue;
    const volume = Number(swap.amount1 < 0n ? -swap.amount1 : swap.amount1);
    if (swap.amount0 < 0n) buy += volume;
    else if (swap.amount0 > 0n) sell += volume;
  }
  const total = buy + sell;
  return total === 0 ? 0 : (buy - sell) / total;
}

export interface UniswapStateConfig {
  client: Pick<PublicClient, 'readContract'>;
  stateView: Address;
  poolId: Hex;
}

export interface SaucerSwapStateConfig {
  client: Pick<PublicClient, 'readContract'>;
  quoter: Address;
  tokenIn: Address;
  tokenOut: Address;
  fee: number;
  probeAmountIn: bigint;
  flow: SwapFlowSource;
  now?: () => number;
}

export interface PoolSnapshot {
  uniswap?: { sqrtPriceX96: bigint; tick: number; lpFee: number; liquidity: bigint };
  saucerswap?: { probeAmountIn: bigint; probeAmountOut: bigint; slippageBps: number; flowImbalance: number; swapCount: number };
}

export class PoolStateFeed {
  constructor(private readonly config: { uniswap?: UniswapStateConfig; saucerswap?: SaucerSwapStateConfig }) {
    if (!config.uniswap && !config.saucerswap) throw new Error('PoolStateFeed needs a Uniswap or SaucerSwap source');
  }

  async snapshot(): Promise<PoolSnapshot> {
    const out: PoolSnapshot = {};
    if (this.config.uniswap) {
      const { client, stateView, poolId } = this.config.uniswap;
      const [slot0, liquidity] = await Promise.all([
        client.readContract({ address: stateView, abi: uniswapStateViewAbi, functionName: 'getSlot0', args: [poolId] }),
        client.readContract({ address: stateView, abi: uniswapStateViewAbi, functionName: 'getLiquidity', args: [poolId] }),
      ]);
      const [sqrtPriceX96, tick, , lpFee] = slot0;
      if (sqrtPriceX96 === 0n) throw new Error('Uniswap v4 pool is not initialised');
      out.uniswap = { sqrtPriceX96, tick: Number(tick), lpFee: Number(lpFee), liquidity };
    }
    if (this.config.saucerswap) {
      const s = this.config.saucerswap;
      const [amountOut] = await s.client.readContract({
        address: s.quoter, abi: saucerSwapQuoterAbi, functionName: 'quoteExactInputSingle',
        args: [{ tokenIn: s.tokenIn, tokenOut: s.tokenOut, amountIn: s.probeAmountIn, fee: s.fee, sqrtPriceLimitX96: 0n }],
      });
      const swaps = await s.flow.recentSwaps();
      const slippageBps = s.probeAmountIn === 0n ? 0 : Math.max(0, Math.round(10_000 - Number(amountOut * 10_000n / s.probeAmountIn)));
      out.saucerswap = {
        probeAmountIn: s.probeAmountIn, probeAmountOut: amountOut, slippageBps,
        flowImbalance: orderFlowImbalance(swaps, (s.now ?? Date.now)()), swapCount: swaps.length,
      };
    }
    return out;
  }
}

export interface NewsItem { title: string; content: string; score?: number; publishedDate?: string }
export interface NewsSentiment { sentiment: number; urgency: number; itemCount: number }

const NewsResponseSchema = z.object({
  results: z.array(z.object({
    title: z.string(), content: z.string().nullish().transform((v) => v ?? ''), score: z.number().nullish(), published_date: z.string().nullish(),
  })),
});

const POSITIVE = ['surge', 'rally', 'gain', 'record', 'adoption', 'approval', 'upgrade', 'partnership', 'launch', 'growth', 'bullish', 'inflow'];
const NEGATIVE = ['hack', 'exploit', 'drop', 'crash', 'lawsuit', 'ban', 'outage', 'liquidation', 'bearish', 'outflow', 'halt', 'depeg', 'sell-off'];
const URGENT = ['breaking', 'urgent', 'hack', 'exploit', 'depeg', 'halt', 'emergency', 'liquidation'];

export function scoreNewsSentiment(items: readonly NewsItem[], now: number): NewsSentiment {
  if (items.length === 0) return { sentiment: 0, urgency: 0, itemCount: 0 };
  let weighted = 0;
  let weightSum = 0;
  let urgentRecent = 0;
  for (const item of items) {
    const words = `${item.title} ${item.content}`.toLowerCase();
    const pos = POSITIVE.filter((w) => words.includes(w)).length;
    const neg = NEGATIVE.filter((w) => words.includes(w)).length;
    const polarity = (pos - neg) / Math.max(1, pos + neg);
    const published = item.publishedDate ? Date.parse(item.publishedDate) : NaN;
    const ageHours = Number.isFinite(published) ? Math.max(0, (now - published) / 3_600_000) : 24;
    const recency = Math.exp(-ageHours / 6);
    const weight = recency * (item.score ?? 1);
    weighted += polarity * weight;
    weightSum += weight;
    if (ageHours <= 1 && URGENT.some((w) => words.includes(w))) urgentRecent += 1;
  }
  return {
    sentiment: weightSum === 0 ? 0 : Math.max(-1, Math.min(1, weighted / weightSum)),
    urgency: Math.min(1, urgentRecent / 3),
    itemCount: items.length,
  };
}

export interface NewsFeedOptions {
  apiKey: string;
  maxResults?: number;
  fetcher?: typeof fetch;
  now?: () => number;
  url?: string;
}

export class NewsFeedClient {
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly options: NewsFeedOptions) {
    if (!options.apiKey) throw new Error('TAVILY_API_KEY is required');
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? Date.now;
  }

  async fetchItems(query = 'breaking crypto DeFi news Ethereum Hedera Uniswap'): Promise<NewsItem[]> {
    const response = await this.fetcher(this.options.url ?? TAVILY_SEARCH_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.options.apiKey}` },
      body: JSON.stringify({ query, topic: 'news', search_depth: 'basic', max_results: this.options.maxResults ?? 10, time_range: 'day' }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Tavily HTTP ${response.status}`);
    const body = NewsResponseSchema.parse(await response.json());
    return body.results.map((r) => ({
      title: r.title, content: r.content, ...(r.score == null ? {} : { score: r.score }),
      ...(r.published_date == null ? {} : { publishedDate: r.published_date }),
    }));
  }

  async snapshot(query?: string): Promise<NewsSentiment & { fetchedAt: number }> {
    const items = await this.fetchItems(query);
    const fetchedAt = this.now();
    return { ...scoreNewsSentiment(items, fetchedAt), fetchedAt };
  }
}
