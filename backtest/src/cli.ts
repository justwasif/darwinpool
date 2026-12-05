#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { generateSyntheticDataset, fetchSwapsFromRpc, loadDataset, type SwapDataset } from './fetcher.js';
import { buildSummary, writeReport } from './report.js';
import { simulate } from './simulator.js';

export async function loadConfiguredDataset(env: NodeJS.ProcessEnv = process.env): Promise<SwapDataset> {
  if (env.BACKTEST_DATASET) return loadDataset(env.BACKTEST_DATASET);
  if (env.BACKTEST_RPC_URL) {
    if (!env.BACKTEST_POOL_ADDRESS || !env.BACKTEST_START_BLOCK || !env.BACKTEST_END_BLOCK) {
      throw new Error('BACKTEST_RPC_URL requires BACKTEST_POOL_ADDRESS, BACKTEST_START_BLOCK and BACKTEST_END_BLOCK');
    }
    return fetchSwapsFromRpc({
      rpcUrl: env.BACKTEST_RPC_URL,
      pool: env.BACKTEST_POOL_ADDRESS as `0x${string}`,
      startBlock: Number(env.BACKTEST_START_BLOCK),
      endBlock: Number(env.BACKTEST_END_BLOCK),
    });
  }
  return generateSyntheticDataset();
}

async function main(): Promise<void> {
  const ds = await loadConfiguredDataset();
  const summary = buildSummary(ds.meta, simulate(ds.swaps));
  const dir = fileURLToPath(new URL('../results/', import.meta.url));
  const out = await writeReport(process.env.BACKTEST_OUT_DIR ?? dir, summary);
  console.log(`dataset: ${ds.meta.name} (${ds.meta.source})`);
  console.log(`LVR reduction ${summary.lvrReductionPct.toFixed(2)}%; wrote`, out);
}

if (process.argv[1] && /cli\.js$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
