import type { AgentGenome, HederaNetwork } from '@darwinpool/shared';
import type { Address } from 'viem';
import { getX402NetworkId, usdcToAtomicString } from './facilitator.js';

export interface GatewayAgentDescriptor {
  label: string;
  ensName: string;
  status: 'alive' | 'pruned';
  genome: AgentGenome;
  quotePriceUsdc: number;
  hederaAccountId: string;
  evmSignerAddress: Address;
  erc8004AgentId?: string | number | bigint | undefined;
  hcs14Uaid?: string | undefined;
  netMargin?: number | undefined;
}

export interface DiscoveryConfig {
  baseUrl: string;
  mcpUrl?: string | undefined;
  webUrl?: string | undefined;
  network: HederaNetwork;
  facilitatorUrl: string;
  usdcAsset: string;
  feePayer?: string | undefined;
  fleetDomain: string;
  agentDirectoryUrl?: string | undefined;
}

export interface A2ASkill {
  id: string;
  name: string;
  description: string;
  tags: string[];
  examples: string[];
  inputModes: string[];
  outputModes: string[];
}

export interface A2AAgentCard {
  protocolVersion: string;
  name: string;
  description: string;
  url: string;
  version: string;
  provider: {
    organization: string;
    url: string;
  };
  capabilities: {
    streaming: boolean;
    pushNotifications: boolean;
    stateTransitionHistory: boolean;
    x402Payments: boolean;
    eip712SignedQuotes: boolean;
  };
  defaultInputModes: string[];
  defaultOutputModes: string[];
  skills: A2ASkill[];
  x402: {
    version: 2;
    scheme: 'exact';
    network: 'hedera:testnet' | 'hedera:mainnet';
    asset: string;
    facilitatorUrl: string;
    quoteEndpoint: string;
    feedbackEndpoint: string;
    payTo?: string | undefined;
    priceUsdc?: number | undefined;
    maxAmountRequired?: string | undefined;
  };
  identity?: {
    label: string;
    ensName: string;
    status: 'alive' | 'pruned';
    generation: number;
    parentId: string | null;
    hederaAccountId: string;
    evmSignerAddress: Address;
    erc8004AgentId: string | null;
    hcs14Uaid: string | null;
  } | undefined;
  endpoints: {
    quote: string;
    feedback: string;
    agents: string;
    agentCard: string;
    ucpManifest: string;
    mcp?: string | undefined;
  };
  fleet?: {
    domain: string;
    activeAgentCount: number;
    agents: Array<{
      label: string;
      ensName: string;
      status: 'alive' | 'pruned';
      quotePriceUsdc: number;
      hederaAccountId: string;
      evmSignerAddress: Address;
      erc8004AgentId: string | null;
      hcs14Uaid: string | null;
      agentCardUrl: string;
      quoteUrl: string;
    }>;
  } | undefined;
}

export interface UcpSkuItem {
  sku: string;
  agentLabel: string;
  agentEnsName: string;
  name: string;
  description: string;
  status: 'alive' | 'pruned';
  price: {
    amount: string;
    amountAtomic: string;
    currency: 'USDC';
    decimals: number;
  };
  payment: {
    protocol: 'x402';
    version: 2;
    scheme: 'exact';
    network: 'hedera:testnet' | 'hedera:mainnet';
    asset: string;
    payTo: string;
    facilitatorUrl: string;
  };
  endpoint: {
    method: 'GET';
    url: string;
    queryParams: string[];
  };
  identity: {
    ensName: string;
    erc8004AgentId: string | null;
    hcs14Uaid: string | null;
    evmSignerAddress: Address;
  };
}

export interface UcpManifest {
  ucpVersion: '1.0';
  merchant: {
    id: string;
    name: string;
    domain: string;
    url: string;
    description: string;
  };
  discovery: {
    agentCardUrl: string;
    ucpWellKnownUrl: string;
    ucpManifestUrl: string;
    mcpServerUrl?: string | undefined;
    publicDirectoryUrl?: string | undefined;
    ensip26Records: {
      'agent.a2a': string;
      'agent.ucp': string;
      'agent.x402': string;
      'agent.mcp'?: string | undefined;
    };
  };
  paymentRails: Array<{
    protocol: 'x402';
    version: 2;
    scheme: 'exact';
    network: 'hedera:testnet' | 'hedera:mainnet';
    currency: 'USDC';
    asset: string;
    decimals: number;
    facilitatorUrl: string;
  }>;
  catalog: UcpSkuItem[];
}

const DARWINPOOL_SKILLS: A2ASkill[] = [
  {
    id: 'risk_quote',
    name: 'LVR & Toxicity Risk Quote',
    description:
      'Computes real-time order-flow toxicity, expected slippage, 1h volatility, and EIP-712 signed dynamic fee recommendation for Uniswap v4 DarwinFeeHook pools.',
    tags: ['defi', 'uniswap-v4', 'risk-quote', 'lvr', 'eip-712', 'x402', 'hedera'],
    examples: [
      'GET /v1/quote?pool=0x1111111111111111111111111111111111111111111111111111111111111111&side=buy&size=10',
    ],
    inputModes: ['application/json'],
    outputModes: ['application/json'],
  },
  {
    id: 'fee_hook_pricing',
    name: 'Uniswap v4 Dynamic Fee Hook Pricing',
    description:
      'Produces canonical 416-byte hookData payloads (RiskQuote struct + 65-byte EIP-712 signature) verifiable on-chain by DarwinFeeHook and QuoteVerifier.',
    tags: ['uniswap-v4', 'hook', 'dynamic-fee', 'eip-712'],
    examples: ['Encode QuoteResponse into hookData for PoolManager.swap'],
    inputModes: ['application/json'],
    outputModes: ['application/json'],
  },
  {
    id: 'feedback',
    name: 'ERC-8004 Counterparty Reputation Feedback',
    description:
      'Accepts post-trade counterparty quality scores and publishes immutable audit entries to the Hedera HCS REPUTATION topic and ERC-8004 ReputationRegistry.',
    tags: ['reputation', 'erc-8004', 'hcs', 'hedera'],
    examples: ['POST /v1/feedback {"agent":"meanrev-02.fleet.darwinpool.eth","counterparty":"0.0.12345","score":0.95}'],
    inputModes: ['application/json'],
    outputModes: ['application/json'],
  },
];

export function buildFleetAgentCard(
  agents: readonly GatewayAgentDescriptor[],
  config: DiscoveryConfig,
): A2AAgentCard {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const activeAgents = agents.filter((a) => a.status === 'alive');
  const x402Network = getX402NetworkId(config.network);

  return {
    protocolVersion: '0.2.5',
    name: 'DarwinPool Evolutionary Risk-Quoting Fleet',
    description:
      'Darwinian fleet of autonomous DeFi risk-quoting agents on Hedera (x402 + HCS + ERC-8004 + HCS-14 + SaucerSwap V2) and Ethereum Sepolia (ENSv2 + Uniswap v4 DarwinFeeHook + CCA).',
    url: baseUrl,
    version: '1.0.0',
    provider: {
      organization: 'DarwinPool',
      url: config.webUrl ?? baseUrl,
    },
    capabilities: {
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: true,
      x402Payments: true,
      eip712SignedQuotes: true,
    },
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    skills: DARWINPOOL_SKILLS,
    x402: {
      version: 2,
      scheme: 'exact',
      network: x402Network,
      asset: config.usdcAsset,
      facilitatorUrl: config.facilitatorUrl,
      quoteEndpoint: `${baseUrl}/v1/quote`,
      feedbackEndpoint: `${baseUrl}/v1/feedback`,
    },
    endpoints: {
      quote: `${baseUrl}/v1/quote`,
      feedback: `${baseUrl}/v1/feedback`,
      agents: `${baseUrl}/v1/agents`,
      agentCard: `${baseUrl}/.well-known/agent-card.json`,
      ucpManifest: `${baseUrl}/.well-known/ucp.json`,
      ...(config.mcpUrl ? { mcp: config.mcpUrl } : {}),
    },
    fleet: {
      domain: config.fleetDomain,
      activeAgentCount: activeAgents.length,
      agents: agents.map((agent) => ({
        label: agent.label,
        ensName: agent.ensName,
        status: agent.status,
        quotePriceUsdc: agent.quotePriceUsdc,
        hederaAccountId: agent.hederaAccountId,
        evmSignerAddress: agent.evmSignerAddress,
        erc8004AgentId: agent.erc8004AgentId !== undefined ? String(agent.erc8004AgentId) : null,
        hcs14Uaid: agent.hcs14Uaid ?? null,
        agentCardUrl: `${baseUrl}/agents/${encodeURIComponent(agent.label)}/.well-known/agent-card.json`,
        quoteUrl: `${baseUrl}/v1/quote?agent=${encodeURIComponent(agent.label)}`,
      })),
    },
  };
}

export function buildPerAgentCard(
  agent: GatewayAgentDescriptor,
  config: DiscoveryConfig,
): A2AAgentCard {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const x402Network = getX402NetworkId(config.network);
  const quoteUrl = `${baseUrl}/v1/quote?agent=${encodeURIComponent(agent.label)}`;
  const cardUrl = `${baseUrl}/agents/${encodeURIComponent(agent.label)}/.well-known/agent-card.json`;

  return {
    protocolVersion: '0.2.5',
    name: `DarwinPool Agent: ${agent.ensName}`,
    description: `Generation ${agent.genome.generation} risk-quoting agent (${agent.genome.model}, riskAppetite=${agent.genome.riskAppetite}) selling EIP-712 signed LVR quotes over Hedera x402.`,
    url: cardUrl,
    version: `1.0.${agent.genome.generation}`,
    provider: {
      organization: 'DarwinPool',
      url: config.webUrl ?? baseUrl,
    },
    capabilities: {
      streaming: false,
      pushNotifications: false,
      stateTransitionHistory: true,
      x402Payments: agent.status === 'alive',
      eip712SignedQuotes: agent.status === 'alive',
    },
    defaultInputModes: ['application/json'],
    defaultOutputModes: ['application/json'],
    skills: DARWINPOOL_SKILLS,
    x402: {
      version: 2,
      scheme: 'exact',
      network: x402Network,
      asset: config.usdcAsset,
      facilitatorUrl: config.facilitatorUrl,
      quoteEndpoint: quoteUrl,
      feedbackEndpoint: `${baseUrl}/v1/feedback`,
      payTo: agent.hederaAccountId,
      priceUsdc: agent.quotePriceUsdc,
      maxAmountRequired: usdcToAtomicString(agent.quotePriceUsdc),
    },
    identity: {
      label: agent.label,
      ensName: agent.ensName,
      status: agent.status,
      generation: agent.genome.generation,
      parentId: agent.genome.parentId,
      hederaAccountId: agent.hederaAccountId,
      evmSignerAddress: agent.evmSignerAddress,
      erc8004AgentId: agent.erc8004AgentId !== undefined ? String(agent.erc8004AgentId) : null,
      hcs14Uaid: agent.hcs14Uaid ?? null,
    },
    endpoints: {
      quote: quoteUrl,
      feedback: `${baseUrl}/v1/feedback`,
      agents: `${baseUrl}/v1/agents`,
      agentCard: cardUrl,
      ucpManifest: `${baseUrl}/.well-known/ucp.json`,
      ...(config.mcpUrl ? { mcp: config.mcpUrl } : {}),
    },
  };
}

export function buildUcpManifest(
  agents: readonly GatewayAgentDescriptor[],
  config: DiscoveryConfig,
): UcpManifest {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const x402Network = getX402NetworkId(config.network);

  const catalog: UcpSkuItem[] = agents
    .filter((a) => a.status === 'alive')
    .map((agent) => ({
      sku: `darwinpool:risk-quote:${agent.label}`,
      agentLabel: agent.label,
      agentEnsName: agent.ensName,
      name: `EIP-712 LVR Risk Quote (${agent.ensName})`,
      description: `Signed Uniswap v4 DarwinFeeHook risk & dynamic-fee quote from ${agent.ensName} (model: ${agent.genome.model}).`,
      status: agent.status,
      price: {
        amount: agent.quotePriceUsdc.toFixed(6),
        amountAtomic: usdcToAtomicString(agent.quotePriceUsdc),
        currency: 'USDC',
        decimals: 6,
      },
      payment: {
        protocol: 'x402',
        version: 2,
        scheme: 'exact',
        network: x402Network,
        asset: config.usdcAsset,
        payTo: agent.hederaAccountId,
        facilitatorUrl: config.facilitatorUrl,
      },
      endpoint: {
        method: 'GET',
        url: `${baseUrl}/v1/quote?agent=${encodeURIComponent(agent.label)}`,
        queryParams: ['pool', 'side', 'size', 'agent', 'mode'],
      },
      identity: {
        ensName: agent.ensName,
        erc8004AgentId: agent.erc8004AgentId !== undefined ? String(agent.erc8004AgentId) : null,
        hcs14Uaid: agent.hcs14Uaid ?? null,
        evmSignerAddress: agent.evmSignerAddress,
      },
    }));

  return {
    ucpVersion: '1.0',
    merchant: {
      id: config.fleetDomain,
      name: 'DarwinPool Risk Quote Gateway',
      domain: config.fleetDomain,
      url: config.webUrl ?? baseUrl,
      description:
        'Autonomous evolutionary agent fleet selling EIP-712 signed LVR risk quotes for Uniswap v4 dynamic-fee hooks over Hedera x402.',
    },
    discovery: {
      agentCardUrl: `${baseUrl}/.well-known/agent-card.json`,
      ucpWellKnownUrl: `${baseUrl}/.well-known/ucp.json`,
      ucpManifestUrl: `${baseUrl}/ucp/manifest.json`,
      ...(config.mcpUrl ? { mcpServerUrl: config.mcpUrl } : {}),
      ...(config.agentDirectoryUrl ? { publicDirectoryUrl: config.agentDirectoryUrl } : {}),
      ensip26Records: {
        'agent.a2a': `${baseUrl}/.well-known/agent-card.json`,
        'agent.ucp': `${baseUrl}/.well-known/ucp.json`,
        'agent.x402': `${baseUrl}/v1/quote`,
        ...(config.mcpUrl ? { 'agent.mcp': config.mcpUrl } : {}),
      },
    },
    paymentRails: [
      {
        protocol: 'x402',
        version: 2,
        scheme: 'exact',
        network: x402Network,
        currency: 'USDC',
        asset: config.usdcAsset,
        decimals: 6,
        facilitatorUrl: config.facilitatorUrl,
      },
    ],
    catalog,
  };
}
