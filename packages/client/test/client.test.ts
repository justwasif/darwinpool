import { riskQuoteDomain, signRiskQuote, decodeQuoteHookData, type RiskQuote } from '@darwinpool/shared';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it, vi } from 'vitest';
import { DarwinPoolClient, SpendCapError, createDarwinPoolMcpServer } from '../src/index.js';

const account = privateKeyToAccount(`0x${'11'.repeat(32)}`);
const hookAddress = '0x00000000000000000000000000000000000000aa' as const;
const chainId = 296;
const agentNode = `0x${'ab'.repeat(32)}` as const;
const poolId = `0x${'cd'.repeat(32)}` as const;
const reasoningHash = `0x${'ef'.repeat(32)}` as const;

async function makeQuoteBody() {
  const risk: RiskQuote = {
    agentNode,
    poolId,
    toxicityBps: 2500n,
    expectedSlippageBps: 15n,
    volatility1hBps: 120n,
    recommendedFeePips: 3000,
    validUntil: 2_000_000_000n,
    reasoningHash,
  };
  const signature = await signRiskQuote(risk, account, riskQuoteDomain(chainId, hookAddress));
  return {
    agent: 'alpha.darwinpool.eth',
    pool: 'ETH/USDC',
    toxicity: 0.25,
    expectedSlippageBps: 15,
    volatility1h: 120,
    liquidationRisk: {},
    recommendedFeePips: 3000,
    validUntil: 2_000_000_000,
    reasoningHash,
    signature,
  };
}

const challenge = {
  x402Version: 2,
  accepts: [{ scheme: 'exact', network: 'hedera:testnet', asset: '0.0.1', amount: '10000', payTo: '0.0.2' }],
};

async function mockGateway() {
  const body = await makeQuoteBody();
  const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/v1/quote')) {
      const headers = new Headers(init?.headers);
      if (!headers.get('PAYMENT-SIGNATURE')) return Response.json(challenge, { status: 402 });
      return Response.json(body, {
        headers: {
          'PAYMENT-RESPONSE': Buffer.from(JSON.stringify({ txId: '0.0.9@1.2', payer: '0.0.3' })).toString('base64'),
        },
      });
    }
    if (url.includes('/v1/feedback')) return Response.json({ ok: true, hcsTxId: '0.0.7@1.1' });
    if (url.includes('agent-card')) return Response.json({ name: 'DarwinPool' });
    if (url.includes('ucp')) return Response.json({ ucp: true });
    return new Response('nf', { status: 404 });
  });
  return fetchMock;
}

const verify = { chainId, hookAddress, signer: account.address, agentNode, poolId };

describe('DarwinPoolClient', () => {
  it('pays on 402, retries, and returns a verified quote with hookData', async () => {
    const fetchMock = await mockGateway();
    const payer = vi.fn(async () => ({ paymentSignature: 'sig-abc' }));
    const client = new DarwinPoolClient({
      gatewayUrl: 'http://gw/',
      fetch: fetchMock as unknown as typeof fetch,
      payer,
      maxSpendUsdc: 0.05,
      verify,
    });
    const r = await client.getRiskQuote({ pool: 'ETH/USDC', side: 'buy', size: 1 });
    expect(payer).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(r.quote.recommendedFeePips).toBe(3000);
    expect(r.paymentReceipt).toMatchObject({ paid: true, amountUsdc: 0.01, txId: '0.0.9@1.2' });
    expect(r.hookData).toBeDefined();
    expect(r.hookData!.length).toBe(834);
    expect(decodeQuoteHookData(r.hookData!).quote.recommendedFeePips).toBe(3000);
  });

  it('rejects a tampered signature when verification is on', async () => {
    const fetchMock = await mockGateway();
    const client = new DarwinPoolClient({
      gatewayUrl: 'http://gw',
      fetch: fetchMock as unknown as typeof fetch,
      payer: async () => ({ paymentSignature: 's' }),
      verify: { ...verify, signer: '0x0000000000000000000000000000000000000001' },
    });
    await expect(client.getRiskQuote({ pool: 'p', side: 'sell', size: 2 })).rejects.toThrow(/signature/);
  });

  it('enforces the spend cap before paying', async () => {
    const fetchMock = await mockGateway();
    const payer = vi.fn(async () => ({ paymentSignature: 'x' }));
    const client = new DarwinPoolClient({
      gatewayUrl: 'http://gw',
      fetch: fetchMock as unknown as typeof fetch,
      payer,
      maxSpendUsdc: 0.001,
    });
    await expect(client.getRiskQuote({ pool: 'p', side: 'buy', size: 1 })).rejects.toBeInstanceOf(SpendCapError);
    expect(payer).not.toHaveBeenCalled();
  });

  it('submits feedback and discovers the fleet', async () => {
    const fetchMock = await mockGateway();
    const client = new DarwinPoolClient({ gatewayUrl: 'http://gw', fetch: fetchMock as unknown as typeof fetch });
    await expect(
      client.submitFeedback({ agent: 'alpha.darwinpool.eth', counterparty: 'me', score: 5 }),
    ).resolves.toMatchObject({ ok: true });
    const call = fetchMock.mock.calls.find((c) => String(c[0]).includes('/v1/feedback'))!;
    expect(call[1]?.method).toBe('POST');
    await expect(client.discoverFleet()).resolves.toEqual({
      agentCard: { name: 'DarwinPool' },
      ucp: { ucp: true },
    });
  });
});

describe('MCP server', () => {
  it('registers tools and executes darwinpool_risk_quote', async () => {
    const fetchMock = await mockGateway();
    const client = new DarwinPoolClient({
      gatewayUrl: 'http://gw',
      fetch: fetchMock as unknown as typeof fetch,
      payer: async () => ({ paymentSignature: 'sig' }),
      verify,
    });
    const server = createDarwinPoolMcpServer(client);
    const mcp = new Client({ name: 't', version: '0' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), mcp.connect(b)]);

    const names = (await mcp.listTools()).tools.map((t) => t.name).sort();
    expect(names).toEqual(['darwinpool_fleet_status', 'darwinpool_risk_quote', 'darwinpool_submit_feedback']);

    const res = (await mcp.callTool({
      name: 'darwinpool_risk_quote',
      arguments: { pool: 'ETH/USDC', side: 'buy', size: 1 },
    })) as { content: Array<{ type: string; text: string }> };
    const parsed = JSON.parse(res.content[0]!.text) as { quote: { recommendedFeePips: number }; hookData: string };
    expect(parsed.quote.recommendedFeePips).toBe(3000);
    expect(parsed.hookData).toMatch(/^0x[0-9a-f]{832}$/);
    await mcp.close();
  });
});
