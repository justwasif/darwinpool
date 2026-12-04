import { describe, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import { NewsFeedClient, OracleConfidenceError, PoolStateFeed, PythOracleFeed, StaleOracleError, orderFlowImbalance, scoreNewsSentiment, type SwapFlowSource } from '../src/feeds.js';

const ETH_ID = `0x${'11'.repeat(32)}` as Hex;
const USDC_ID = `0x${'22'.repeat(32)}` as Hex;
const NOW = 1_800_000_000_000;

function pythResponse(publishTime: number, conf = '1000000') {
  return new Response(JSON.stringify({
    parsed: [
      { id: ETH_ID.slice(2), price: { price: '300000000000', conf, expo: -8, publish_time: publishTime } },
      { id: USDC_ID.slice(2), price: { price: '100000000', conf: '100000', expo: -8, publish_time: publishTime } },
    ],
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

describe('PythOracleFeed', () => {
  it('parses live prices, scales exponents and requests the Hermes latest endpoint', async () => {
    let requested = '';
    const feed = new PythOracleFeed({
      feedIds: { 'ETH/USD': ETH_ID, 'USDC/USD': USDC_ID }, now: () => NOW,
      fetcher: async (url) => { requested = String(url); return pythResponse(NOW / 1000 - 5); },
    });
    const snap = await feed.snapshot();
    expect(requested.startsWith('https://hermes.pyth.network/v2/updates/price/latest?')).toBe(true);
    expect(snap.prices['ETH/USD']!.price).toBeCloseTo(3000, 6);
    expect(snap.prices['ETH/USD']!.confidence).toBeCloseTo(0.01, 6);
    expect(snap.prices['USDC/USD']!.price).toBeCloseTo(1, 6);
  });

  it('rejects stale prices and wide confidence intervals', async () => {
    const stale = new PythOracleFeed({ feedIds: { 'ETH/USD': ETH_ID }, now: () => NOW, fetcher: async () => pythResponse(NOW / 1000 - 600) });
    await expect(stale.snapshot()).rejects.toBeInstanceOf(StaleOracleError);
    const wide = new PythOracleFeed({ feedIds: { 'ETH/USD': ETH_ID }, now: () => NOW, fetcher: async () => pythResponse(NOW / 1000, '50000000000') });
    await expect(wide.snapshot()).rejects.toBeInstanceOf(OracleConfidenceError);
  });

  it('fails on HTTP errors and missing feeds', async () => {
    const bad = new PythOracleFeed({ feedIds: { 'ETH/USD': ETH_ID }, fetcher: async () => new Response('x', { status: 503 }) });
    await expect(bad.snapshot()).rejects.toThrow(/HTTP 503/);
    const missing = new PythOracleFeed({ feedIds: { 'HBAR/USD': `0x${'33'.repeat(32)}` as Hex }, now: () => NOW, fetcher: async () => pythResponse(NOW / 1000) });
    await expect(missing.snapshot()).rejects.toThrow(/no price for HBAR/);
  });
});

describe('PoolStateFeed', () => {
  it('reads Uniswap v4 StateView slot0 and liquidity and rejects uninitialised pools', async () => {
    const client = {
      readContract: async ({ functionName }: { functionName: string }) => functionName === 'getSlot0'
        ? [79228162514264337593543950336n, 0, 0, 3000] : 5_000_000n,
    };
    const feed = new PoolStateFeed({ uniswap: { client: client as never, stateView: '0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c' as Address, poolId: ETH_ID } });
    const snap = await feed.snapshot();
    expect(snap.uniswap).toEqual({ sqrtPriceX96: 79228162514264337593543950336n, tick: 0, lpFee: 3000, liquidity: 5_000_000n });
    const empty = new PoolStateFeed({ uniswap: { client: { readContract: async () => [0n, 0, 0, 0] } as never, stateView: '0x0000000000000000000000000000000000000001' as Address, poolId: ETH_ID } });
    await expect(empty.snapshot()).rejects.toThrow(/not initialised/);
  });

  it('derives SaucerSwap quoter slippage and flow imbalance', async () => {
    const flow: SwapFlowSource = { recentSwaps: async () => [
      { amount0: -100n, amount1: 300n, ts: NOW - 1000 }, { amount0: 50n, amount1: 100n, ts: NOW - 2000 }, { amount0: -1n, amount1: 1n, ts: NOW - 9_000_000 },
    ] };
    const client = { readContract: async () => [990n, 0n, 0, 0n] };
    const feed = new PoolStateFeed({ saucerswap: { client: client as never, quoter: '0x00000000000000000000000000000000001535b2' as Address, tokenIn: '0x0000000000000000000000000000000000000001' as Address, tokenOut: '0x0000000000000000000000000000000000000002' as Address, fee: 1500, probeAmountIn: 1000n, flow, now: () => NOW } });
    const snap = await feed.snapshot();
    expect(snap.saucerswap).toEqual({ probeAmountIn: 1000n, probeAmountOut: 990n, slippageBps: 100, flowImbalance: 0.5, swapCount: 3 });
  });

  it('requires at least one source', () => {
    expect(() => new PoolStateFeed({})).toThrow(/needs a Uniswap or SaucerSwap/);
  });
});

describe('orderFlowImbalance', () => {
  it('is bounded, signed by buy-side volume and ignores out-of-window swaps', () => {
    expect(orderFlowImbalance([], NOW)).toBe(0);
    expect(orderFlowImbalance([{ amount0: -10n, amount1: 10n, ts: NOW }], NOW)).toBe(1);
    expect(orderFlowImbalance([{ amount0: 10n, amount1: 10n, ts: NOW }], NOW)).toBe(-1);
    expect(orderFlowImbalance([{ amount0: 10n, amount1: 10n, ts: NOW - 7_200_000 }], NOW)).toBe(0);
  });
});

describe('NewsFeedClient', () => {
  it('sends the Tavily key as a bearer token and scores the returned items', async () => {
    let auth = '';
    const news = new NewsFeedClient({
      apiKey: 'tvly-test', now: () => NOW,
      fetcher: async (_url, init) => {
        auth = String((init?.headers as Record<string, string>).authorization);
        return new Response(JSON.stringify({ results: [
          { title: 'Breaking: DeFi protocol exploit drains pool', content: 'hack confirmed', published_date: new Date(NOW - 600_000).toISOString() },
          { title: 'Uniswap v4 adoption record', content: 'growth and launch', published_date: new Date(NOW - 600_000).toISOString() },
        ] }), { status: 200 });
      },
    });
    const snap = await news.snapshot();
    expect(auth).toBe('Bearer tvly-test');
    expect(snap.itemCount).toBe(2);
    expect(snap.urgency).toBeGreaterThan(0);
    expect(snap.sentiment).toBeGreaterThanOrEqual(-1);
    expect(snap.sentiment).toBeLessThanOrEqual(1);
  });

  it('requires an API key and surfaces HTTP errors', async () => {
    expect(() => new NewsFeedClient({ apiKey: '' })).toThrow(/TAVILY_API_KEY/);
    const news = new NewsFeedClient({ apiKey: 'k', fetcher: async () => new Response('no', { status: 401 }) });
    await expect(news.fetchItems()).rejects.toThrow(/HTTP 401/);
  });

  it('scores neutral when there is no news', () => {
    expect(scoreNewsSentiment([], NOW)).toEqual({ sentiment: 0, urgency: 0, itemCount: 0 });
  });
});
