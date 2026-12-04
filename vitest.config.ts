import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const workspaces = [
  'scripts',
  'packages/shared',
  'packages/hedera',
  'packages/ens',
  'packages/uniswap',
  'packages/client',
  'agents/runtime',
  'agents/genomes',
  'agents/evolution',
  'services/x402-gateway',
  'services/indexer',
  'apps/web',
  'backtest',
];

export default defineConfig({
  envDir: false,
  test: {
    maxWorkers: 1,
    projects: workspaces.map((workspace) => ({
      envDir: false,
      test: {
        name: workspace.split('/').at(-1),
        root: fileURLToPath(new URL(`./${workspace}/`, import.meta.url)),
        include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
        environment: 'node',
        maxWorkers: 1,
      },
    })),
  },
});
