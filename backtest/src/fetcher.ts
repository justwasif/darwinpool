import { readFile } from 'node:fs/promises';
import { createPublicClient, http, parseAbiItem } from 'viem';
import { z } from 'zod';

export const SwapSchema = z.object({
  block: z.number().int().nonnegative(),
  timestamp: z.number().int().nonnegative(),
  side: z.enum(['buy', 'sell']),
  /** Absolute swap notional in USDC. */
  notionalUsd: z.number().positive(),
  /** Execution price, USDC per ETH. */
  price: z.number().positive(),
});
export type Swap = z.infer<typeof SwapSchema>;

export interface DatasetMeta {
  name: string;
  source: string;
  pool: string;
  startBlock: number;
  endBlock: number;
}

export interface SwapDataset {
  meta: DatasetMeta;
  swaps: Swap[];
}

const DatasetSchema = z.object({
  meta: z.object({
    name: z.string(),
    source: z.string(),
    pool: z.string(),
    startBlock: z.number(),
    endBlock: z.number(),
  }),
  swaps: z.array(SwapSchema),
});

function parseCsv(text: string): Swap[] {
  const [head, ...rows] = text.trim().split(/\r?\n/);
  const cols = (head ?? '').split(',').map((c) => c.trim());
  return rows
    .filter((r) => r.trim())
    .map((r) => {
      const cells = r.split(',');
      const o: Record<string, string> = {};
      cols.forEach((c, i) => (o[c] = (cells[i] ?? '').trim()));
      return SwapSchema.parse({
        block: Number(o.block),
        timestamp: Number(o.timestamp),
        side: o.side,
        notionalUsd: Number(o.notionalUsd),
        price: Number(o.price),
      });
    });
}

/** Load a JSON ({meta, swaps}) or CSV (block,timestamp,side,notionalUsd,price) swap dataset. */
export async function loadDataset(path: string, meta?: Partial<DatasetMeta>): Promise<SwapDataset> {
  const text = await readFile(path, 'utf8');
  if (path.endsWith('.csv')) {
    const swaps = parseCsv(text).sort((a, b) => a.timestamp - b.timestamp);
    return {
      meta: {
        name: meta?.name ?? path,
        source: meta?.source ?? `csv:${path}`,
        pool: meta?.pool ?? 'unknown',
        startBlock: meta?.startBlock ?? swaps[0]?.block ?? 0,
        endBlock: meta?.endBlock ?? swaps.at(-1)?.block ?? 0,
      },
      swaps,
    };
  }
  const parsed = DatasetSchema.parse(JSON.parse(text));
  return { meta: parsed.meta, swaps: [...parsed.swaps].sort((a, b) => a.timestamp - b.timestamp) };
}

const SWAP_EVENT = parseAbiItem(
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)',
);

export interface RpcFetchOptions {
  rpcUrl: string;
  pool: `0x${string}`;
  startBlock: number;
  endBlock: number;
  chunk?: number;
  /** Pool token0 is USDC (6 decimals) and token1 is WETH (18), as in the 0.05% mainnet pool. */
}

/** Fetch Uniswap v3 Swap logs for a USDC(token0)/WETH(token1) pool. Timestamps interpolate between the two edge blocks. */
export async function fetchSwapsFromRpc(o: RpcFetchOptions): Promise<SwapDataset> {
  const client = createPublicClient({ transport: http(o.rpcUrl) });
  const chunk = BigInt(o.chunk ?? 2000);
  const [b0, b1] = await Promise.all([
    client.getBlock({ blockNumber: BigInt(o.startBlock) }),
    client.getBlock({ blockNumber: BigInt(o.endBlock) }),
  ]);
  const t0 = Number(b0.timestamp);
  const secPerBlock = o.endBlock > o.startBlock ? (Number(b1.timestamp) - t0) / (o.endBlock - o.startBlock) : 12;
  const swaps: Swap[] = [];
  for (let from = BigInt(o.startBlock); from <= BigInt(o.endBlock); from += chunk) {
    const to = from + chunk - 1n > BigInt(o.endBlock) ? BigInt(o.endBlock) : from + chunk - 1n;
    const logs = await client.getLogs({ address: o.pool, event: SWAP_EVENT, fromBlock: from, toBlock: to });
    for (const l of logs) {
      const { amount0, amount1, sqrtPriceX96 } = l.args;
      if (amount0 === undefined || amount1 === undefined || sqrtPriceX96 === undefined || l.blockNumber === null) continue;
      const ratio = Number(sqrtPriceX96) / 2 ** 96;
      const raw = ratio * ratio; // wei per micro-USDC
      if (raw === 0 || amount0 === 0n) continue;
      const abs0 = amount0 < 0n ? -amount0 : amount0;
      const block = Number(l.blockNumber);
      swaps.push({
        block,
        timestamp: Math.round(t0 + (block - o.startBlock) * secPerBlock),
        side: amount1 < 0n ? 'buy' : 'sell',
        notionalUsd: Number(abs0) / 1e6,
        price: 1e12 / raw,
      });
    }
  }
  return {
    meta: {
      name: `rpc:${o.pool}:${o.startBlock}-${o.endBlock}`,
      source: 'viem getLogs (Uniswap v3 Swap events); timestamps interpolated between edge blocks',
      pool: o.pool,
      startBlock: o.startBlock,
      endBlock: o.endBlock,
    },
    swaps,
  };
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic SYNTHETIC ETH/USDC swap stream (not real chain data): random-walk price with informed
 * traders who bet on the upcoming move in bursts, plus uninformed noise flow. Used when no RPC/dataset is given.
 */
export function generateSyntheticDataset(seed = 42, count = 1500): SwapDataset {
  const r = rng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const startBlock = 20_000_000;
  const prices: number[] = [];
  let p = 3000;
  for (let i = 0; i < count + 10; i++) {
    const regime = Math.floor(i / 150) % 3 === 1 ? 3 : 1;
    p *= 1 + (gauss() * 8 * regime) / 1e4;
    prices.push(p);
  }
  const swaps: Swap[] = [];
  let informedBurst = 0;
  for (let i = 0; i < count; i++) {
    if (informedBurst === 0 && r() < 0.03) informedBurst = 10 + Math.floor(r() * 15);
    const informed = informedBurst > 0;
    if (informed) informedBurst--;
    const future = prices[i + 5] ?? p;
    const cur = prices[i] ?? p;
    const side: 'buy' | 'sell' = informed ? (future >= cur ? 'buy' : 'sell') : r() < 0.5 ? 'buy' : 'sell';
    const notionalUsd = Math.round((informed ? 20_000 + r() * 80_000 : 500 + r() * 8_000) * 100) / 100;
    swaps.push({ block: startBlock + i, timestamp: 1_700_000_000 + i * 12, side, notionalUsd, price: cur });
  }
  return {
    meta: {
      name: 'synthetic-eth-usdc',
      source: `synthetic deterministic generator seed=${seed} (NOT real chain data)`,
      pool: 'synthetic:ETH/USDC',
      startBlock,
      endBlock: startBlock + count - 1,
    },
    swaps,
  };
}
