import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { serve } from '@hono/node-server';
import type { AgentRuntime } from '@darwinpool/runtime';
import { createLiveGateway } from './live-app.js';

const env: Record<string, string | undefined> = parseEnv(
  readFileSync(new URL('../../../.env.local', import.meta.url), 'utf8'),
);

async function main(): Promise<void> {
  const verifyOnce = process.argv.includes('--verify-once');
  const dataPort = Number(env.X402_DATA_PORT ?? 3413);
  const gatewayPort = Number(env.X402_GATEWAY_PORT ?? 3411);

  const live = await createLiveGateway(env, {
    // Only a third-party seller: the fleet's own data endpoint below is refused by the agents.
    dataUrl: env.X402_DATA_URL,
    gatewayPort,
  });
  const { runtimes, poolId } = live;
  const dataServer = serve({ fetch: live.dataApp.fetch, port: dataPort });
  const gateway = serve({ fetch: live.gatewayApp.fetch, port: gatewayPort }, (info) => {
    console.log(`@darwinpool/x402-gateway listening on http://localhost:${info.port} (network=testnet)`);
  });

  const shutdown = (): void => {
    gateway.close();
    dataServer.close();
    live.close();
  };

  if (!verifyOnce) {
    process.on('SIGINT', () => {
      shutdown();
      process.exit(0);
    });
    return;
  }

  try {
    const quotes: Array<Record<string, unknown>> = [];
    for (const id of ['momentum-01', 'meanrev-02', 'naive-03']) {
      const rt = runtimes.get(id) as AgentRuntime;
      const tries = id === 'momentum-01' ? 2 : 1;
      for (let i = 0; i < tries; i += 1) {
        const q = await rt.priceQuote({ poolId, side: 'sell', size: 5000 });
        quotes.push({
          agent: id,
          attempt: i + 1,
          result: JSON.parse(JSON.stringify(q, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v))),
        });
      }
    }
    const base = `http://127.0.0.1:${gatewayPort}`;
    const status = async (path: string): Promise<number> => (await fetch(`${base}${path}`)).status;
    const checks = {
      agentCard: await status('/.well-known/agent-card.json'),
      ucp: await status('/.well-known/ucp.json'),
      quoteUnpaid: await status(`/v1/quote?pool=${poolId}&side=sell&size=5000`),
    };
    if (checks.agentCard !== 200 || checks.ucp !== 200 || checks.quoteUnpaid !== 402) {
      throw new Error(`gateway checks failed: ${JSON.stringify(checks)}`);
    }
    console.log(JSON.stringify({ quotes, checks }, null, 2));
  } finally {
    shutdown();
  }
  process.exit(0);
}

main().catch((err: unknown) => {
  console.error('[live] failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
