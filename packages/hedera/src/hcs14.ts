import { HCS14Client, createUaid, parseHcs14Did } from '@hashgraphonline/standards-sdk';
import { hashCanonical, type HederaNetwork } from '@darwinpool/shared';
import type { Address } from 'viem';
export interface AgentIdentityBinding { ensName: string; network: HederaNetwork; accountId: string; registry: Address; agentId: bigint }
export class Hcs14IdentityManager {
  constructor(readonly sdk = new HCS14Client()) {}
  private routing(binding: AgentIdentityBinding) {
    if (!/^(?:[a-z0-9-]+\.)+eth$/.test(binding.ensName) || !/^\d+\.\d+\.\d+$/.test(binding.accountId) || !/^0x[\da-f]{40}$/i.test(binding.registry) || binding.agentId < 0n) throw new Error('Invalid agent identity binding');
    const network = binding.network;
    if (network !== 'mainnet' && network !== 'testnet') throw new Error('Invalid Hedera network');
    return { registry: `eip155:${network === 'mainnet' ? 295 : 296}:${binding.registry.toLowerCase()}`, proto: 'hcs-14', nativeId: this.sdk.toHederaCaip10(network, binding.accountId), uid: binding.agentId.toString(), domain: binding.ensName };
  }
  async build(binding: AgentIdentityBinding, did?: string) {
    const params = this.routing(binding);
    if (did) return this.sdk.createUaid(did, params);
    return createUaid({ registry: params.registry, name: binding.ensName, version: '1', protocol: 'hcs-14', nativeId: `${params.nativeId}/${params.uid}`, skills: [] }, params, { includeParams: true });
  }
  parse(uaid: string) { return parseHcs14Did(uaid); }
  async verify(uaid: string, binding: AgentIdentityBinding, verifyOnchain?: (binding: AgentIdentityBinding, did?: string) => Promise<boolean>) {
    try {
      const parsed = this.parse(uaid);
      const params = this.routing(binding);
      if (Object.entries(params).some(([k, v]) => parsed.params[k] !== v)) return false;
      if (uaid.startsWith('uaid:aid:') && uaid !== await this.build(binding)) return false;
      // A syntactically valid UAID is not proof of control; callers must check live ENS/registry ownership.
      if (!verifyOnchain) return false;
      return await verifyOnchain(binding, parsed.params.src);
    } catch { return false; }
  }
  bindingHash(binding: AgentIdentityBinding) { return hashCanonical(this.routing(binding)); }
}
