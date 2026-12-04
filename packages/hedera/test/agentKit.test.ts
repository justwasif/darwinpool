import { afterEach, describe, it, expect, vi } from 'vitest';
import { Client, PrivateKey, Transaction, TopicId, Status } from '@hashgraph/sdk';
import { HederaAgentKitBridge } from '../src/agentKit.js';
const clients: Client[] = [];
const client = () => { const c = Client.forTestnet().setOperator('0.0.123', PrivateKey.generateECDSA()); clients.push(c); return c; };
afterEach(() => { for (const c of clients.splice(0)) c.close(); vi.restoreAllMocks(); });
describe('official Hedera Agent Kit bridge', () => {
  it('loads real account, HCS and token tools for the agent client', () => {
    const bridge = new HederaAgentKitBridge(client(), { allowedTools: ['transfer_hbar_tool', 'create_topic_tool', 'associate_token_tool'], authorize: async () => false });
    expect(bridge.listTools().map((v) => v.name).sort()).toEqual(['associate_token_tool', 'create_topic_tool', 'transfer_hbar_tool']);
    expect(bridge.toolkit.getHederaAgentKitAPI().context.accountId).toBe('0.0.123');
  });
  it('refuses nonallowlisted tools and prevents execution when guardrails block', async () => {
    const authorize = vi.fn().mockResolvedValue(false);
    const bridge = new HederaAgentKitBridge(client(), { allowedTools: ['create_topic_tool'], authorize });
    await expect(bridge.execute('delete_account_tool', {})).rejects.toThrow('not allowed');
    await expect(bridge.execute('create_topic_tool', {})).rejects.toThrow('guardrail');
    expect(authorize).toHaveBeenCalledTimes(1);
  });
  it('requires operator and explicit allowlist', () => {
    const c = Client.forTestnet(); clients.push(c);
    expect(() => new HederaAgentKitBridge(c, { allowedTools: ['create_topic_tool'], authorize: async () => true })).toThrow('configured');
    expect(() => new HederaAgentKitBridge(client(), { allowedTools: [], authorize: async () => true })).toThrow('allowlist');
  });
});
