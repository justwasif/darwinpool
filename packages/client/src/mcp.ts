#!/usr/bin/env node
import { createServer } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { DarwinPoolClient } from './client.js';

const text = (value: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2) }],
});

export function createDarwinPoolMcpServer(client: DarwinPoolClient): McpServer {
  const server = new McpServer({ name: 'darwinpool', version: '0.1.0' });

  server.registerTool(
    'darwinpool_risk_quote',
    {
      description:
        'Buy a signed DarwinPool risk quote over x402 (paid automatically). Returns the verified QuoteResponse and DarwinFeeHook hookData when verification is configured.',
      inputSchema: {
        pool: z.string(),
        side: z.enum(['buy', 'sell']),
        size: z.number().positive(),
        agent: z.string().optional(),
      },
    },
    async ({ pool, side, size, agent }) => {
      const r = await client.getRiskQuote({ pool, side, size, ...(agent ? { agent } : {}) });
      return text(r);
    },
  );

  server.registerTool(
    'darwinpool_fleet_status',
    { description: 'List living DarwinPool agents with A2A agent-card and UCP discovery metadata.', inputSchema: {} },
    async () => text(await client.discoverFleet()),
  );

  server.registerTool(
    'darwinpool_submit_feedback',
    {
      description: 'Submit reputation feedback about a DarwinPool agent.',
      inputSchema: {
        agent: z.string(),
        counterparty: z.string(),
        score: z.number(),
        comment: z.string().optional(),
        quoteTxId: z.string().optional(),
        reasoningHash: z.string().regex(/^0x[\da-fA-F]{64}$/).optional(),
      },
    },
    async (a) =>
      text(
        await client.submitFeedback({
          agent: a.agent,
          counterparty: a.counterparty,
          score: a.score,
          ...(a.comment !== undefined ? { comment: a.comment } : {}),
          ...(a.quoteTxId !== undefined ? { quoteTxId: a.quoteTxId } : {}),
          ...(a.reasoningHash !== undefined ? { reasoningHash: a.reasoningHash as `0x${string}` } : {}),
        }),
      ),
  );

  return server;
}

export async function startMcpServer(
  client: DarwinPoolClient,
  opts: { http?: boolean; port?: number } = {},
): Promise<{ close: () => Promise<void> }> {
  if (!opts.http) {
    const server = createDarwinPoolMcpServer(client);
    await server.connect(new StdioServerTransport());
    return { close: () => server.close() };
  }
  const port = opts.port ?? Number(process.env.MCP_PORT || 3413);
  const http = createServer((req, res) => {
    // Stateless: a fresh server + transport per request.
    const server = createDarwinPoolMcpServer(client);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined } as never);
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    void server
      .connect(transport as never)
      .then(() => transport.handleRequest(req, res))
      .catch(() => {
        if (!res.headersSent) res.writeHead(500).end();
      });
  });
  await new Promise<void>((resolve) => http.listen(port, resolve));
  return { close: () => new Promise<void>((resolve) => http.close(() => resolve())) };
}

function clientFromEnv(): DarwinPoolClient {
  const gatewayUrl = process.env.DARWINPOOL_GATEWAY_URL ?? 'http://localhost:3402';
  const maxSpendUsdc = process.env.DARWINPOOL_MAX_SPEND_USDC;
  return new DarwinPoolClient({
    gatewayUrl,
    ...(maxSpendUsdc ? { maxSpendUsdc: Number(maxSpendUsdc) } : {}),
  });
}

if (process.argv[1] && /mcp\.js$/.test(process.argv[1])) {
  const http = process.argv.includes('--http');
  startMcpServer(clientFromEnv(), { http }).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
