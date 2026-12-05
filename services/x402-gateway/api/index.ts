// Vercel serverless entry for the hosted x402 gateway (https://darwinpool-gateway.vercel.app).
// Mounts the same live Hedera-testnet gateway that `src/live.ts` runs locally, plus the
// fleet's paid market-data endpoint under /data (sold to outside agents, never bought by
// our own), so judges and other teams' agents can buy without the builder's laptop.
import { handle } from '@hono/node-server/vercel';
import { Hono } from 'hono';
import { createLiveGateway, type LiveGateway } from '../dist/live-app.js';

export const config = { maxDuration: 60 };

const publicHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
const baseUrl = (process.env.X402_GATEWAY_BASE_URL || (publicHost ? `https://${publicHost}` : 'http://localhost:3411')).replace(/\/+$/, '');

let live: Promise<LiveGateway> | undefined;
function getLive(): Promise<LiveGateway> {
  live ??= createLiveGateway(process.env, {
    baseUrl,
    // Agents buy data only from a third-party x402 seller; never from this service's own /data.
    dataUrl: process.env.X402_DATA_URL,
    keystorePath: '/tmp/darwinpool-agents.keystore.json',
  }).catch((err: unknown) => {
    live = undefined; // retry on the next request instead of caching a failed boot
    throw err;
  });
  return live;
}

const app = new Hono();
let dataRouter: Hono | undefined;
app.all('/data/*', async (c) => {
  const { dataApp } = await getLive();
  // Mount under /data so the original request object is passed through untouched
  // (re-creating it from the Node adapter's request throws "Illegal invocation").
  dataRouter ??= new Hono().route('/data', dataApp);
  return dataRouter.fetch(c.req.raw);
});
app.all('*', async (c) => (await getLive()).gatewayApp.fetch(c.req.raw));
app.onError((err, c) => c.json({ error: 'gateway unavailable', detail: err.message }, 503));

export default handle(app);
