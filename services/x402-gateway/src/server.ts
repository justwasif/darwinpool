import { serve } from '@hono/node-server';
import type { Address } from 'viem';
import { createGatewayApp, type GatewayAgentRuntimeAdapter, type GatewayDependencies, type GatewayHcsPublisher } from './app.js';
import { parseBuilderAddressesEnv } from './facilitator.js';

export interface ServerOptions {
  port?: number | undefined;
  network?: 'testnet' | 'mainnet' | undefined;
  baseUrl?: string | undefined;
  mcpUrl?: string | undefined;
  webUrl?: string | undefined;
  fleetDomain?: string | undefined;
  agentDirectoryUrl?: string | undefined;
  usdcAsset?: string | undefined;
  feePayer?: string | undefined;
  facilitatorUrl?: string | undefined;
  adminApiKey?: string | undefined;
  humanApprovalSignerAddress?: Address | undefined;
  epochId?: string | undefined;
  builderControlledAddresses?: readonly string[] | undefined;
  agents?: readonly GatewayAgentRuntimeAdapter[] | undefined;
  hcs?: GatewayHcsPublisher | undefined;
  now?: (() => number) | undefined;
}

export function resolveServerOptions(env: NodeJS.ProcessEnv = process.env): ServerOptions {
  const portRaw = env.X402_GATEWAY_PORT ?? env.PORT;
  const port = portRaw ? Number(portRaw) : undefined;
  const network = env.HEDERA_NETWORK === 'mainnet' ? 'mainnet' : env.HEDERA_NETWORK === 'testnet' ? 'testnet' : undefined;
  return {
    port: port !== undefined && Number.isFinite(port) ? port : undefined,
    network,
    baseUrl: env.X402_GATEWAY_BASE_URL ?? undefined,
    mcpUrl: env.X402_MCP_URL ?? undefined,
    webUrl: env.X402_WEB_URL ?? undefined,
    fleetDomain: env.X402_FLEET_DOMAIN ?? undefined,
    agentDirectoryUrl: env.X402_AGENT_DIRECTORY_URL ?? undefined,
    usdcAsset: env.X402_USDC_ASSET ?? undefined,
    feePayer: env.X402_FEE_PAYER ?? undefined,
    facilitatorUrl: env.X402_FACILITATOR_URL ?? undefined,
    adminApiKey: env.ADMIN_API_KEY ?? undefined,
    humanApprovalSignerAddress: env.HUMAN_APPROVAL_SIGNER_ADDRESS ? (env.HUMAN_APPROVAL_SIGNER_ADDRESS as Address) : undefined,
    epochId: env.EPOCH_ID ?? undefined,
    builderControlledAddresses: parseBuilderAddressesEnv(env.BUILDER_CONTROLLED_ADDRESSES),
  };
}

export function startServer(options: ServerOptions): ReturnType<typeof serve> {
  const port = options.port ?? 3411;
  const deps: GatewayDependencies = {
    network: options.network,
    port,
    baseUrl: options.baseUrl,
    mcpUrl: options.mcpUrl,
    webUrl: options.webUrl,
    fleetDomain: options.fleetDomain,
    agentDirectoryUrl: options.agentDirectoryUrl,
    usdcAsset: options.usdcAsset,
    feePayer: options.feePayer,
    facilitatorUrl: options.facilitatorUrl,
    adminApiKey: options.adminApiKey,
    humanApprovalSignerAddress: options.humanApprovalSignerAddress,
    epochId: options.epochId,
    builderControlledAddresses: options.builderControlledAddresses,
    agents: options.agents ?? [],
    hcs: options.hcs ?? stubHcs(),
    now: options.now,
  };
  const app = createGatewayApp(deps);
  return serve({ fetch: app.fetch, port }, (info) => {
    // eslint-disable-next-line no-console
    console.log(`@darwinpool/x402-gateway listening on http://localhost:${info.port} (network=${deps.network ?? 'testnet'})`);
  });
}

function stubHcs(): GatewayHcsPublisher {
  const stub = async (entry: unknown): Promise<{ txId: string; sequenceNumber?: string | undefined }> => {
    void entry;
    return { txId: `stub-${Date.now()}` };
  };
  return {
    publishPnlEntry: stub,
    publishReputationEntry: stub,
    publishDecisionEntry: stub,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  startServer(resolveServerOptions());
}
