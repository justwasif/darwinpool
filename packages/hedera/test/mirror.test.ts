import { describe, it, expect, vi } from 'vitest';
import { MirrorNodeClient } from '../src/mirror.js';
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
async function collect<T>(iter: AsyncIterable<T>) { const out: T[] = []; for await (const row of iter) out.push(row); return out; }
describe('Mirror Node REST transport', () => {
  it('paginates in sequence order, decodes base64 and supports resumable cursors', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(response({ messages: [{ sequence_number: 8, message: Buffer.from('{"a":1}').toString('base64'), consensus_timestamp: '1.1' }], links: { next: '/api/v1/topics/0.0.1/messages?sequencenumber=gt:8' } })).mockResolvedValueOnce(response({ messages: [{ sequence_number: 9, message: Buffer.from('hello').toString('base64'), consensus_timestamp: '1.2' }], links: { next: null } }));
    const client = new MirrorNodeClient('testnet', fetcher);
    const rows = await collect(client.readTopicMessages('0.0.1', 7));
    expect(rows.map((v) => v.decodedMessage)).toEqual(['{"a":1}', 'hello']);
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('sequencenumber=gt:7');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('maps account, token and transaction endpoints to the configured network', async () => {
    const fetcher = vi.fn().mockImplementation(async () => response({})); const client = new MirrorNodeClient('mainnet', fetcher);
    await client.getAccount('0.0.1'); await client.getTokenBalances('0.0.2'); await client.getTransaction('0.0.1@123.456');
    expect(fetcher.mock.calls.map((v) => String(v[0]))).toEqual(['https://mainnet-public.mirrornode.hedera.com/api/v1/accounts/0.0.1', 'https://mainnet-public.mirrornode.hedera.com/api/v1/tokens/0.0.2/balances', 'https://mainnet-public.mirrornode.hedera.com/api/v1/transactions/0.0.1-123-456']);
    expect(client.hashscan('topic', '0.0.1')).toBe('https://hashscan.io/mainnet/topic/0.0.1');
  });
  it('surfaces HTTP failure and refuses cross-origin pagination', async () => {
    const client = new MirrorNodeClient('testnet', vi.fn().mockResolvedValue(response({}, 429)));
    await expect(client.getAccount('0.0.1')).rejects.toThrow('429');
    await expect(client.get('https://attacker.invalid/api/v1/accounts/1')).rejects.toThrow('pagination');
  });
  it('rejects duplicate cursors, invalid base64 and pagination loops', async () => {
    for (const messages of [[{ sequence_number: 0, message: 'eA==' }], [{ sequence_number: 1, message: '@' }]]) {
      const client = new MirrorNodeClient('testnet', vi.fn().mockResolvedValue(response({ messages, links: { next: null } })));
      await expect(collect(client.readTopicMessages('0.0.1'))).rejects.toThrow();
    }
    const next = '/api/v1/topics/0.0.1/messages';
    const client = new MirrorNodeClient('testnet', vi.fn().mockImplementation(async () => response({ messages: [], links: { next } })));
    await expect(collect(client.readTopicMessages('0.0.1'))).rejects.toThrow('cycle');
  });
});
