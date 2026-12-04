import { describe, it, expect } from 'vitest';
import { Hcs14IdentityManager } from '../src/hcs14.js';
import { HEDERA_TESTNET_ERC8004 } from '@darwinpool/shared';
const binding = { ensName: 'meanrev-02.fleet.darwinpool.eth', network: 'testnet' as const, accountId: '0.0.123', registry: HEDERA_TESTNET_ERC8004.identity, agentId: 7n };
describe('official HCS-14 UAID utilities', () => {
  it('builds and parses deterministic AID identifiers bound to ENS, Hedera and ERC-8004', async () => {
    const manager = new Hcs14IdentityManager(); const uaid = await manager.build(binding);
    expect(uaid).toMatch(/^uaid:aid:/);
    expect(await manager.build(binding)).toBe(uaid);
    const parsed = manager.parse(uaid);
    expect(parsed.params.domain).toBe(binding.ensName);
    expect(parsed.params.nativeId).toBe('hedera:testnet:0.0.123');
    expect(await manager.verify(uaid, binding, async () => true)).toBe(true);
    expect(await manager.verify(uaid, binding)).toBe(false);
    expect(await manager.verify(uaid, { ...binding, agentId: 8n }, async () => true)).toBe(false);
    expect(await manager.verify(uaid, binding, async () => false)).toBe(false);
  });
  it('wraps DID identifiers and requires live verification rather than pretending syntax proves control', async () => {
    const manager = new Hcs14IdentityManager(); const uaid = await manager.build(binding, 'did:web:example.com');
    expect(uaid).toMatch(/^uaid:did:/);
    expect(await manager.verify(uaid, binding, async () => true)).toBe(true);
    expect(await manager.verify('invalid', binding, async () => true)).toBe(false);
    expect(manager.bindingHash(binding)).not.toBe(manager.bindingHash({ ...binding, accountId: '0.0.124' }));
    await expect(manager.build({ ...binding, accountId: 'bad' })).rejects.toThrow('Invalid');
  });
});
