import { createPublicClient, createWalletClient, http, parseAbi, type Address, type Hex, type LocalAccount, type PublicClient, type WalletClient, type Chain, type Transport, type Abi } from 'viem';
import { hedera, hederaTestnet } from 'viem/chains';
import { HEDERA_NETWORKS, HEDERA_TESTNET_ERC8004, type HederaNetwork } from '@darwinpool/shared';
export const IDENTITY_ABI = parseAbi([
  'function register(string agentURI) returns (uint256 agentId)', 'function setAgentURI(uint256 agentId, string newURI)',
  'function tokenURI(uint256 agentId) view returns (string)', 'function ownerOf(uint256 agentId) view returns (address)',
  'function getAgentWallet(uint256 agentId) view returns (address)',
]);
export const REPUTATION_ABI = parseAbi([
  'function giveFeedback(uint256 agentId, int128 value, uint8 valueDecimals, string tag1, string tag2, string endpoint, string feedbackURI, bytes32 feedbackHash)',
  'function getSummary(uint256 agentId, address[] clientAddresses, string tag1, string tag2) view returns (uint64 count, int128 summaryValue, uint8 summaryValueDecimals)',
]);
export const VALIDATION_ABI = parseAbi([
  'function validationRequest(address validatorAddress, uint256 agentId, string requestURI, bytes32 requestHash)',
  'function getValidationStatus(bytes32 requestHash) view returns (address validatorAddress, uint256 agentId, uint8 response, bytes32 responseHash, string tag, uint256 lastUpdate)',
]);
export interface RegistryAddresses { identity: Address; reputation: Address; validation?: Address }
export class Erc8004Client {
  constructor(readonly publicClient: PublicClient, readonly walletClient: WalletClient<Transport, Chain, LocalAccount>, readonly addresses: RegistryAddresses) {}
  static create(network: HederaNetwork, account: LocalAccount, addresses?: RegistryAddresses, rpcUrl = HEDERA_NETWORKS[network].rpcUrl) {
    const registries = addresses ?? (network === 'testnet' ? HEDERA_TESTNET_ERC8004 : undefined);
    if (!registries) throw new Error('Explicit ERC-8004 deployments required for mainnet');
    const chain = network === 'testnet' ? hederaTestnet : hedera;
    return new Erc8004Client(createPublicClient({ chain, transport: http(rpcUrl) }), createWalletClient({ chain, transport: http(rpcUrl), account }), registries);
  }
  private async write(address: Address, abi: Abi, functionName: string, args: readonly unknown[]) {
    if (!await this.publicClient.getCode({ address })) throw new Error('Registry is not deployed on configured network');
    const { request } = await this.publicClient.simulateContract({ address, abi, functionName, args, account: this.walletClient.account });
    const hash = await this.walletClient.writeContract({ ...request, chain: this.walletClient.chain, account: this.walletClient.account });
    const receipt = await this.publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== 'success') throw new Error(`ERC-8004 transaction reverted: ${hash}`);
    return { hash, receipt };
  }
  registerAgent(uri: string) { return this.write(this.addresses.identity, IDENTITY_ABI, 'register', [uri]); }
  setAgentUri(id: bigint, uri: string) { return this.write(this.addresses.identity, IDENTITY_ABI, 'setAgentURI', [id, uri]); }
  async getAgent(id: bigint) {
    const [uri, owner, wallet] = await Promise.all([
      this.publicClient.readContract({ address: this.addresses.identity, abi: IDENTITY_ABI, functionName: 'tokenURI', args: [id] }),
      this.publicClient.readContract({ address: this.addresses.identity, abi: IDENTITY_ABI, functionName: 'ownerOf', args: [id] }),
      this.publicClient.readContract({ address: this.addresses.identity, abi: IDENTITY_ABI, functionName: 'getAgentWallet', args: [id] }),
    ]);
    return { id, uri, owner, wallet };
  }
  giveFeedback(id: bigint, value: bigint, valueDecimals: number, tag1: string, tag2: string, endpoint: string, feedbackUri: string, feedbackHash: Hex) {
    return this.write(this.addresses.reputation, REPUTATION_ABI, 'giveFeedback', [id, value, valueDecimals, tag1, tag2, endpoint, feedbackUri, feedbackHash]);
  }
  getSummary(id: bigint, clients: Address[], tag1 = '', tag2 = '') {
    if (clients.length === 0) throw new Error('Explicit feedback client filter required');
    return this.publicClient.readContract({ address: this.addresses.reputation, abi: REPUTATION_ABI, functionName: 'getSummary', args: [id, clients, tag1, tag2] });
  }
  private validationAddress() { if (!this.addresses.validation) throw new Error('Validation registry deployment must be configured explicitly'); return this.addresses.validation; }
  requestValidation(validator: Address, id: bigint, uri: string, hash: Hex) { return this.write(this.validationAddress(), VALIDATION_ABI, 'validationRequest', [validator, id, uri, hash]); }
  getValidationStatus(hash: Hex) { return this.publicClient.readContract({ address: this.validationAddress(), abi: VALIDATION_ABI, functionName: 'getValidationStatus', args: [hash] }); }
}
