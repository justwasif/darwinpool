import { Client, PrivateKey } from '@hashgraph/sdk';
import type { HederaNetwork } from '@darwinpool/shared';
export interface HederaClientConfig { network: HederaNetwork; operatorId: string; operatorKey: string | PrivateKey }
export class HederaClientFactory {
  static create(config: HederaClientConfig): Client {
    if (config.network !== 'testnet' && config.network !== 'mainnet') throw new Error('Unsupported Hedera network');
    const key = typeof config.operatorKey === 'string' ? PrivateKey.fromStringECDSA(config.operatorKey.replace(/^0x/, '')) : config.operatorKey;
    if (key.type !== 'secp256k1') throw new Error('An ECDSA operator key is required');
    const client = config.network === 'testnet' ? Client.forTestnet() : Client.forMainnet();
    client.setOperator(config.operatorId, key);
    return client;
  }
}
