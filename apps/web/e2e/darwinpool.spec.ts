import { test as base, expect } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const BACKTEST_FILE = path.join(os.tmpdir(), 'darwinpool-e2e-backtest-summary.json');
const H = (c: string) => `0x${c.repeat(64)}`;
const ALIVE = 'meanrev-02.fleet.darwinpool.eth';
const PRUNED = 'momentum-01.fleet.darwinpool.eth';
const CHILD = 'child-03.fleet.darwinpool.eth';

const pnl = {
  revenue: 12.5, inferenceCost: 1, dataCost: 0.5, gasCost: 0.25, hedgeLoss: 0.75, netPnl: 10,
  entryCount: 4, excludedTestCount: 2, excludedTestRevenue: 99, excludedBuilderCount: 0, excludedBuilderRevenue: 0,
};
const genome = { baseFeeBps: 12, volatilityScaleBps: 40, toxicityThreshold: 70, maxSpreadBps: 90, quoteTtlSec: 30, hedgeRatioBps: 5000 };
const mkAgent = (ensName: string, status: string, node: string) => ({
  ensName, node, label: ensName.split('.')[0], parentEnsName: null,
  generation: 1, status, signerAddress: `0x${'1'.repeat(40)}`, hederaAccountId: '0.0.1234',
  erc8004Id: '7', hcs14Uaid: 'uaid:aid:test', genome, pnl,
});
const agents = [mkAgent(ALIVE, 'alive', H('a')), mkAgent(PRUNED, 'pruned', H('b'))];

const routes: Record<string, unknown> = {
  '/health': { status: 'ok', network: 'E2E Mock Net', chainId: 11155111 },
  '/v1/fleet': { agents },
  [`/v1/agents/${ALIVE}`]: { agent: agents[0], pnl, pnlEntries: [], decisions: [], reputation: [], hookEvents: [] },
  '/v1/hook-events': {
    events: [
      { eventType: 'QuoteRejected', poolId: H('c'), agentNode: H('b'), agentName: PRUNED, feeBps: 30, reason: 'AgentPruned', txHash: H('d'), timestamp: 1_700_000_000_000 },
      { eventType: 'QuoteApplied', poolId: H('c'), agentNode: H('a'), agentName: ALIVE, feeBps: 12, txHash: H('e'), timestamp: 1_700_000_100_000 },
    ],
  },
  '/v1/evolution': {
    epochs: [{ epochId: 3, closedAt: 1_700_000_000_000, totalAgents: 2, survivorCount: 1, prunedAgents: [PRUNED], spawnedAgents: [{ ensName: CHILD, parentEnsName: ALIVE, generation: 2 }], txHashes: [H('f')] }],
    events: [{ epochId: 3, type: 'spawn', agentEnsName: CHILD, parentEnsName: ALIVE, genomeDiff: { baseFeeBps: { from: 12, to: 15 } }, txHash: H('f'), timestamp: 1_700_000_000_000 }],
    auctions: [{ auctionId: 'auc-1', agentEnsName: CHILD, tokenSymbol: 'CH03', tokenAddress: `0x${'2'.repeat(40)}`, ccaContractAddress: `0x${'3'.repeat(40)}`, clearingPrice: '1.2345', currencyRaised: '777', graduated: true, finalized: false, v4PoolId: H('9') }],
  },
};
const series = Array.from({ length: 6 }, (_, i) => ({
  step: i + 1, midPrice: 100 + i, fixedFeeBps: 5, darwinFeeBps: 12,
  fixedCumulativeLvrUsd: i, darwinCumulativeLvrUsd: i / 2,
  fixedCumulativeNetPnlUsd: i * 2 - 3, darwinCumulativeNetPnlUsd: i * 3 - 2,
}));
const backtest = {
  generatedAt: '2026-01-01T00:00:00Z', totalSwaps: 4321,
  fixedFee: { feeBps: 5, totalFeeRevenueUsd: 100, totalLvrLossUsd: 80, netLpPnlUsd: 20 },
  darwinHook: { avgFeeBps: 12, totalFeeRevenueUsd: 150, totalLvrLossUsd: 40, netLpPnlUsd: 110 },
  lvrReductionPct: 50, netLpImprovementUsd: 90, series,
};

function listen(server: http.Server, port: number) {
  return new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
}

const test = base.extend<{ mocks: void }>({
  mocks: [
    async ({}, use) => {
      fs.writeFileSync(BACKTEST_FILE, JSON.stringify(backtest));
      const indexer = http.createServer((req, res) => {
        const p = (req.url ?? '').split('?')[0]!;
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Content-Type', 'application/json');
        const body = routes[p];
        res.statusCode = body ? 200 : 404;
        res.end(JSON.stringify(body ?? { error: 'not found' }));
      });
      const gateway = http.createServer((req, res) => {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Content-Type', 'application/json');
        const ok = (req.url ?? '').includes('close-epoch');
        res.statusCode = ok ? 200 : 404;
        res.end(JSON.stringify({ epochId: 4, prunedAgents: [PRUNED], spawnedAgents: [{ ensName: 'child-04.fleet.darwinpool.eth', parentEnsName: ALIVE }], txHashes: [H('7')] }));
      });
      await listen(indexer, 3412);
      await listen(gateway, 3411);
      await use();
      await new Promise((r) => indexer.close(r));
      await new Promise((r) => gateway.close(r));
      fs.rmSync(BACKTEST_FILE, { force: true });
    },
    { auto: true } as never,
  ],
});

test('fleet page renders live agents', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('E2E Mock Net').first()).toBeVisible();
  await expect(page.getByText(ALIVE).first()).toBeVisible();
});

test('agent page renders live detail', async ({ page }) => {
  await page.goto(`/agents/${ALIVE}`);
  await expect(page.getByRole('heading', { name: ALIVE }).first()).toBeVisible();
});

test('quote page loads live agents', async ({ page }) => {
  await page.goto('/quote');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('hook playground: pruned mode shows QuoteRejected and live events', async ({ page }) => {
  await page.goto('/hook');
  await expect(page.getByTestId('hook-events-table')).toContainText('QuoteApplied');
  await page.getByTestId('mode-pruned').click();
  await expect(page.getByTestId('hook-event')).toContainText('QuoteRejected (Pruned)');
  await expect(page.getByTestId('hook-fee')).toContainText('30 bps');
  await expect(page.getByTestId('hook-rebate')).toHaveText('0');
  await page.getByTestId('mode-no_hook_data').click();
  await expect(page.getByTestId('hook-event')).toContainText('DefaultFallback');
});

test('evolution: epochs, CCA cards and close report', async ({ page }) => {
  await page.goto('/evolution');
  await expect(page.getByTestId('epoch-item')).toContainText('Epoch 3');
  await expect(page.getByTestId('cca-card')).toContainText('1.2345');
  await expect(page.getByTestId('cca-card')).toContainText('777');
  await page.getByTestId('admin-key').fill('e2e-secret');
  await page.getByTestId('close-epoch').click();
  await expect(page.getByTestId('close-report')).toContainText('child-04.fleet.darwinpool.eth');
});

test('backtest renders chart and metrics', async ({ page }) => {
  await page.goto('/backtest');
  await expect(page.getByTestId('pnl-chart')).toBeVisible();
  await expect(page.getByTestId('backtest-metrics')).toContainText('4321');
  await expect(page.getByTestId('lvr-reduction')).toContainText('5000 bps');
});
