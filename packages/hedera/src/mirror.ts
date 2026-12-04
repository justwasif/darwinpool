import { HEDERA_NETWORKS, hashscanUrl, type HederaNetwork } from '@darwinpool/shared';
export interface MirrorMessage { consensus_timestamp: string; sequence_number: number; message: string; chunk_info?: { initial_transaction_id: unknown; number: number; total: number } | null }
export interface MirrorPage<T> { links: { next: string | null }; messages?: T[]; balances?: T[] }
export class MirrorNodeClient {
  readonly baseUrl: string;
  constructor(readonly network: HederaNetwork, readonly fetcher: typeof fetch = fetch, baseUrl = HEDERA_NETWORKS[network].mirrorUrl) { this.baseUrl = new URL(baseUrl).origin; }
  async get<T>(path: string): Promise<T> {
    const url = new URL(path, this.baseUrl);
    if (url.origin !== this.baseUrl || !url.pathname.startsWith('/api/v1/')) throw new Error('Invalid mirror pagination URL');
    const response = await this.fetcher(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`Mirror node HTTP ${response.status}`);
    return await response.json() as T;
  }
  getAccount(id: string) { return this.get<{ account: string; evm_address: string | null; balance: { balance: number; tokens: { token_id: string; balance: number }[] } }>(`/api/v1/accounts/${encodeURIComponent(id)}`); }
  getTokenBalances(id: string) { return this.get<MirrorPage<{ account: string; balance: number }>>(`/api/v1/tokens/${encodeURIComponent(id)}/balances`); }
  getTransaction(id: string) { return this.get<{ transactions: Record<string, unknown>[] }>(`/api/v1/transactions/${encodeURIComponent(id.replace('@', '-').replace(/\.(\d+)$/, '-$1'))}`); }
  async *readTopicMessages(id: string, afterSequence = 0): AsyncGenerator<MirrorMessage & { decodedMessage: string }> {
    if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) throw new Error('Invalid sequence cursor');
    let path: string | null = `/api/v1/topics/${encodeURIComponent(id)}/messages?order=asc&limit=100&sequencenumber=gt:${afterSequence}`;
    const visited = new Set<string>();
    let sequence = afterSequence;
    while (path) {
      if (visited.has(path)) throw new Error('Mirror pagination cycle');
      visited.add(path);
      const page: MirrorPage<MirrorMessage> = await this.get(path);
      if (!Array.isArray(page.messages)) throw new Error('Invalid mirror topic response');
      for (const m of page.messages) {
        if (!Number.isSafeInteger(m.sequence_number) || m.sequence_number <= sequence) throw new Error('Nonmonotonic mirror sequence');
        sequence = m.sequence_number;
        if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(m.message)) throw new Error('Invalid base64 HCS message');
        yield { ...m, decodedMessage: Buffer.from(m.message, 'base64').toString('utf8') };
      }
      path = page.links.next;
    }
  }
  hashscan(kind: Parameters<typeof hashscanUrl>[1], id: string) { return hashscanUrl(this.network, kind, id); }
}
