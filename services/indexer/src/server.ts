import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createPublicClient, http } from 'viem';
import { createIndexerApp, type IndexerNetwork } from './api.js';
import { PostgresIndexerStore } from './db.js';
import { EvmEventIngestor, HcsMirrorIngestor, IndexerPoller, type EvmLogLike, type EvmPublicClient } from './ingest.js';

const DEFAULT_PORT = 3412;
const DEFAULT_POLL_INTERVAL_MS = 15_000;

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() !== '' ? value.trim() : undefined;
}

function splitList(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((v) => v.trim())
    .filter((v) => v !== '');
}

export async function startIndexer(): Promise<{ port: number; close: () => Promise<void> }> {
  const databaseUrl = env('DATABASE_URL');
  if (!databaseUrl) throw new Error('DATABASE_URL is required for the indexer');

  const port = Number(env('INDEXER_PORT') ?? DEFAULT_PORT);
  const hederaNetwork = (env('HEDERA_NETWORK') === 'mainnet' ? 'mainnet' : 'testnet') as IndexerNetwork['hedera'];
  const network: IndexerNetwork = { hedera: hederaNetwork, evm: env('EVM_CHAIN_ID') === '1' ? 'mainnet' : 'sepolia' };
  const mirrorUrl = env('HEDERA_MIRROR_URL')
    ?? (hederaNetwork === 'mainnet' ? 'https://mainnet-public.mirrornode.hedera.com' : 'https://testnet.mirrornode.hedera.com');

  const store = new PostgresIndexerStore(databaseUrl);
  await store.init();

  const hcs = new HcsMirrorIngestor({
    store,
    mirrorUrl,
    topics: {
      pnl: env('HCS_PNL_LEDGER_TOPIC_ID'),
      decisions: env('HCS_DECISIONS_TOPIC_ID'),
      reputation: env('HCS_REPUTATION_TOPIC_ID'),
      evolution: env('HCS_EVOLUTION_TOPIC_ID'),
    },
  });

  const rpcUrl = env('EVM_RPC_URL');
  let evm: EvmEventIngestor | undefined;
  if (rpcUrl) {
    const viemClient = createPublicClient({ transport: http(rpcUrl) });
    const client: EvmPublicClient = {
      getLogs: (params) => (viemClient as unknown as { getLogs: (p: unknown) => Promise<EvmLogLike[]> }).getLogs(params),
      getBlockNumber: () => viemClient.getBlockNumber(),
    };
    evm = new EvmEventIngestor({
      store,
      publicClient: client,
      addresses: {
        feeHook: env('DARWIN_FEE_HOOK_ADDRESS'),
        fleetController: env('FLEET_CONTROLLER_ADDRESS'),
        speciationLauncher: env('SPECIATION_LAUNCHER_ADDRESS'),
        ensRegistry: env('ENS_V2_REGISTRY_ADDRESS') ?? env('ENS_REGISTRY_ADDRESS'),
      },
      chainId: Number(env('EVM_CHAIN_ID') ?? (network.evm === 'mainnet' ? 1 : 11155111)),
      startBlock: env('EVM_START_BLOCK') ? BigInt(env('EVM_START_BLOCK') as string) : 0n,
      blockRange: env('EVM_BLOCK_RANGE') ? BigInt(env('EVM_BLOCK_RANGE') as string) : 500n,
    });
  }

  const poller = new IndexerPoller({
    hcs,
    evm,
    intervalMs: Number(env('INDEXER_POLL_INTERVAL_MS') ?? DEFAULT_POLL_INTERVAL_MS),
    logger: {
      info: (msg) => console.log(`[indexer] ${msg}`),
      error: (msg, err) => console.error(`[indexer] ${msg}`, err),
    },
  });

  const app = createIndexerApp({
    store,
    builderControlledAddresses: splitList(env('BUILDER_CONTROLLED_ADDRESSES')),
    network,
  });

  const server = serve({ fetch: app.fetch, port });
  poller.start();

  const close = async (): Promise<void> => {
    poller.stop();
    await store.close();
    await server.close();
  };

  console.log(`[indexer] listening on :${port} (hedera=${network.hedera}, evm=${network.evm})`);
  return { port, close };
}

const invokedFile = process.argv[1] != null ? resolve(process.argv[1]) : null;
const isEntrypoint = invokedFile != null && fileURLToPath(import.meta.url) === invokedFile;
if (isEntrypoint || process.env.INDEXER_AUTOSTART === 'true') {
  startIndexer().catch((err: unknown) => {
    console.error('[indexer] failed to start', err);
    process.exitCode = 1;
  });
}
