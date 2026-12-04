export type HederaNetwork = 'testnet' | 'mainnet';
export const HEDERA_NETWORKS = {
  testnet: { chainId: 296, mirrorUrl: 'https://testnet.mirrornode.hedera.com', rpcUrl: 'https://testnet.hashio.io/api' },
  mainnet: { chainId: 295, mirrorUrl: 'https://mainnet-public.mirrornode.hedera.com', rpcUrl: 'https://mainnet.hashio.io/api' },
} as const;
export const SEPOLIA_ADDRESSES = {
  poolManager: '0xE03A1074c86CFeDd5C142C4F04F1a1536e203543', positionManager: '0x429ba70129df741B2Ca2a85BC3A2a3328e5c09b4',
  stateView: '0xe1dd9c3fa50edb962e442f60dfbc432e24537e4c', universalRouter: '0x3a9d48ab9751398bbfa63ad67599bb04e4bdf98b',
  permit2: '0x000000000022D473030F116dDEE9F6B43aC78BA3', ensEthRegistry: '0x67b728a792e789a8978b30cf1b3b641f19354b43',
  ensEthRegistrar: '0xa4449a0dd2b83007553d9b1d28b583a46a805a30', ensBatchRegistrar: '0xfe2aab6df1cbff84534ce65d9e4a755ba02d6795',
  ensUniversalResolver: '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe',
} as const;
export const HEDERA_TESTNET_ERC8004 = {
  identity: '0x8004A818BFB912233c491871b3d84c89A494BD9e', reputation: '0x8004B663056A597Dffe9eCcC1965A193B7388713',
} as const;
export const SAUCERSWAP_V2 = {
  testnet: {
    router: { id: '0.0.1414040', address: '0x0000000000000000000000000000000000159398' },
    factory: { id: '0.0.1197038', address: '0x00000000000000000000000000000000001243ee' },
    quoter: { id: '0.0.1390002', address: '0x00000000000000000000000000000000001535b2' },
  },
  mainnet: {
    router: { id: '0.0.3949434', address: '0x00000000000000000000000000000000003c437a' },
    factory: { id: '0.0.3946833', address: '0x00000000000000000000000000000000003c3951' },
    quoter: { id: '0.0.3949424', address: '0x00000000000000000000000000000000003c4370' },
  },
} as const;
export function hashscanUrl(network: HederaNetwork, kind: 'account' | 'token' | 'topic' | 'transaction' | 'contract', id: string): string {
  return `https://hashscan.io/${network}/${kind}/${encodeURIComponent(id)}`;
}
export function etherscanUrl(network: 'sepolia' | 'mainnet', kind: 'address' | 'tx', id: string): string {
  return `https://${network === 'sepolia' ? 'sepolia.' : ''}etherscan.io/${kind}/${encodeURIComponent(id)}`;
}
