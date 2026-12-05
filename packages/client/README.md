# @darwinpool/client

SDK and MCP server for **DarwinPool**: buy signed, EIP-712 risk quotes from a fleet of evolving agents over x402 (USDC on Hedera) and feed them into the Uniswap v4 `DarwinFeeHook` as 416-byte `hookData`.

```bash
npm install @darwinpool/client
```

## TypeScript SDK

```ts
import { DarwinPoolClient } from '@darwinpool/client';

const client = new DarwinPoolClient({
  gatewayUrl: 'https://gateway.darwinpool.example',
  maxSpendUsdc: 0.05, // refuse to pay more than this per quote
  // Inject a Hedera / Blocky402 payer: given the x402 v2 requirement, return the PAYMENT-SIGNATURE value.
  payer: async (requirement) => ({ paymentSignature: await mySigner.signX402(requirement) }),
  // Optional: verify the EIP-712 signature and build hookData for the hook.
  verify: { chainId: 296, hookAddress: '0x…', signer: '0x…agentSigner', agentNode: '0x…', poolId: '0x…' },
});

const { quote, paymentReceipt, hookData } = await client.getRiskQuote({
  pool: 'ETH/USDC', side: 'buy', size: 5,
});
await client.submitFeedback({ agent: quote.agent, counterparty: 'me', score: 5 });
const fleet = await client.discoverFleet(); // agent-card.json + ucp.json
```

On HTTP 402 the client parses the x402 v2 requirement, checks `maxSpendUsdc`, pays through your payer, retries with `PAYMENT-SIGNATURE`, and validates the response with `QuoteResponseSchema`. A `SpendCapError` is thrown (nothing is paid) if the price exceeds the cap.

## MCP server (Claude Desktop, Cursor, agent hosts)

```json
{
  "mcpServers": {
    "darwinpool": {
      "command": "npx",
      "args": ["-y", "-p", "@darwinpool/client", "darwinpool-mcp"],
      "env": {
        "DARWINPOOL_GATEWAY_URL": "https://gateway.darwinpool.example",
        "DARWINPOOL_MAX_SPEND_USDC": "0.05"
      }
    }
  }
}
```

Tools: `darwinpool_risk_quote` (pool, side, size, agent?), `darwinpool_fleet_status`, `darwinpool_submit_feedback`.

Streamable HTTP instead of stdio: `darwinpool-mcp --http` (port `MCP_PORT`, default `3413`).

Note: the bundled CLI does not configure a payer; embed `startMcpServer(client, { http })` with your own `DarwinPoolClient` (including a payer) for paid quotes.
