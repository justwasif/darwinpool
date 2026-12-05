import type {
  AgentDetailResponse,
  EvolutionResponse,
  FleetResponse,
  HookEventRecord,
} from './types';

export function getIndexerBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_INDEXER_URL || process.env.INDEXER_URL;
  if (!raw) return 'http://127.0.0.1:3412';
  if (raw.startsWith('/')) {
    const clean = raw.replace(/\/+$/, '');
    if (typeof window !== 'undefined') return clean;
    // Server-side self-calls must use the public production domain: the per-deployment
    // VERCEL_URL sits behind Vercel Deployment Protection and answers 302 → login.
    const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
    const origin = host ? `https://${host}` : `http://127.0.0.1:${process.env.PORT ?? 3410}`;
    return `${origin}${clean}`;
  }
  return raw.replace(/\/+$/, '');
}

export function getGatewayBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_GATEWAY_URL ||
    process.env.GATEWAY_URL ||
    'http://127.0.0.1:3411'
  ).replace(/\/+$/, '');
}

export async function fetchLiveJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      ...(init?.headers || {}),
    },
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status} from ${url}${text ? `: ${text.slice(0, 240)}` : ''}`);
  }

  return (await response.json()) as T;
}

export async function fetchIndexerHealth(): Promise<{
  ok: boolean;
  status?: string;
  network?: string;
  hederaNetwork?: string;
  evmChainId?: number;
}> {
  try {
    const data = await fetchLiveJson<Record<string, unknown>>(`${getIndexerBaseUrl()}/health`);
    return {
      ok: true,
      status: String(data.status ?? 'online'),
      network: String(data.network ?? data.chain ?? 'Sepolia + Hedera Testnet'),
      hederaNetwork: String(data.hederaNetwork ?? 'testnet'),
      evmChainId: typeof data.chainId === 'number' ? data.chainId : 11155111,
    };
  } catch {
    return { ok: false };
  }
}

export async function fetchFleet(): Promise<FleetResponse> {
  return fetchLiveJson<FleetResponse>(`${getIndexerBaseUrl()}/v1/fleet`);
}

export async function fetchAgentDetail(name: string): Promise<AgentDetailResponse> {
  return fetchLiveJson<AgentDetailResponse>(
    `${getIndexerBaseUrl()}/v1/agents/${encodeURIComponent(name)}`,
  );
}

export async function fetchHookEvents(agentNode?: string): Promise<{ events: HookEventRecord[] }> {
  const query = agentNode ? `?agentNode=${encodeURIComponent(agentNode)}` : '';
  const raw = await fetchLiveJson< HookEventRecord[] | { events?: HookEventRecord[]; hookEvents?: HookEventRecord[] }>(
    `${getIndexerBaseUrl()}/v1/hook-events${query}`,
  );
  if (Array.isArray(raw)) {
    return { events: raw };
  }
  return { events: raw.events ?? raw.hookEvents ?? [] };
}

export async function fetchEvolution(): Promise<EvolutionResponse> {
  return fetchLiveJson<EvolutionResponse>(`${getIndexerBaseUrl()}/v1/evolution`);
}

export async function fetchPendingGuardrails(): Promise<{
  pending: Array<{
    actionId: string;
    agent: string;
    reason: string;
    proposedFeeBps?: number;
    timestamp: string | number;
  }>;
}> {
  const raw = await fetchLiveJson<
    | Array<{
        actionId: string;
        agent: string;
        reason: string;
        proposedFeeBps?: number;
        timestamp: string | number;
      }>
    | {
        pending?: Array<{
          actionId: string;
          agent: string;
          reason: string;
          proposedFeeBps?: number;
          timestamp: string | number;
        }>;
      }
  >(`${getGatewayBaseUrl()}/v1/guardrails/pending`);
  if (Array.isArray(raw)) {
    return { pending: raw };
  }
  return { pending: raw.pending ?? [] };
}

export async function approveGuardrailAction(
  actionId: string,
  approverNote?: string,
): Promise<Record<string, unknown>> {
  return fetchLiveJson<Record<string, unknown>>(
    `${getGatewayBaseUrl()}/v1/guardrails/${encodeURIComponent(actionId)}/approve`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approved: true, note: approverNote ?? 'Human operator approved via Agent UI' }),
    },
  );
}

export function formatUsd(val: string | number | undefined | null): string {
  if (val === undefined || val === null || val === '') return '$0.0000';
  const num = typeof val === 'number' ? val : Number(val);
  if (Number.isNaN(num)) return String(val);
  const sign = num < 0 ? '-' : '';
  return `${sign}$${Math.abs(num).toFixed(4)}`;
}

export function buildEtherscanTxUrl(txHash: string, chainId = 11155111): string {
  const prefix = chainId === 1 ? 'https://etherscan.io' : 'https://sepolia.etherscan.io';
  return `${prefix}/tx/${txHash}`;
}

export function buildHashscanTxUrl(txOrId: string, network = 'testnet'): string {
  return `https://hashscan.io/${network}/transaction/${txOrId}`;
}

export function buildHashscanTopicUrl(topicId: string, network = 'testnet'): string {
  return `https://hashscan.io/${network}/topic/${topicId}`;
}
