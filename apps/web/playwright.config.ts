import { defineConfig } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';

export const BACKTEST_FILE = path.join(os.tmpdir(), 'darwinpool-e2e-backtest-summary.json');

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 60_000,
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:3410' },
  webServer: {
    command: 'npx next start -p 3410',
    url: 'http://127.0.0.1:3410',
    reuseExistingServer: false,
    timeout: 120_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    env: {
      INDEXER_URL: 'http://127.0.0.1:3412',
      GATEWAY_URL: 'http://127.0.0.1:3411',
      BACKTEST_SUMMARY_PATH: BACKTEST_FILE,
    },
  },
});
