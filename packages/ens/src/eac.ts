import { encodeAbiParameters, keccak256, parseAbi, stringToHex, zeroHash, type Abi, type Address, type Hex, type PublicClient, type WalletClient } from 'viem';

export const eacAbi = parseAbi([
  'function grantRoles(uint256 resource, uint256 roleBitmap, address account) returns (bool)',
  'function revokeRoles(uint256 resource, uint256 roleBitmap, address account) returns (bool)',
  'function hasRoles(uint256 resource, uint256 roleBitmap, address account) view returns (bool)',
  'event EACRolesChanged(uint256 indexed resource, address indexed account, uint256 oldRoleBitmap, uint256 newRoleBitmap)',
]);
export const registryAbi = [...eacAbi, ...parseAbi([
  'function register(string label, address owner, address registry, address resolver, uint256 roleBitmap, uint64 expiry) returns (uint256)',
  'function getResource(uint256 anyId) view returns (uint256)',
])] as const;
export const ROLE_SET_TEXT = 1n << 4n;
export const ROLE_SET_DATA = 1n << 36n;
// DarwinPool reserves an otherwise unused registry nybble; configure FleetController to this same value.
export const ROLE_LIVE_SIGNER = 1n << 116n;
export const ROLE_QUOTE_EDIT = ROLE_SET_TEXT;
export const ROLE_PRICING_EDIT = ROLE_SET_TEXT;
export const ROLE_CHILD_DELEGATION_ADMIN = ROLE_SET_TEXT << 128n;
export const REGULAR_ROLE_MASK = (1n << 128n) - 1n;
export const ADMIN_ROLE_MASK = REGULAR_ROLE_MASK << 128n;
export function adminRoles(roles: bigint) { validateRoles(roles); if ((roles & ADMIN_ROLE_MASK) !== 0n) throw new Error('Expected regular roles'); return roles << 128n; }
export function validateRoles(roles: bigint) {
  if (roles <= 0n || roles >= 1n << 256n) throw new Error('Invalid role bitmap');
  for (let i = 0n; i < 256n; i += 4n) if (((roles >> i) & 15n) > 1n) throw new Error('ENS EAC roles occupy one bit per nybble');
}
export function resolverResource(node: Hex, key?: string): bigint { return BigInt(keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }], [node, key === undefined ? zeroHash : keccak256(stringToHex(key))]))); }
export async function sendContract(publicClient: PublicClient, walletClient: WalletClient, address: Address, abi: Abi, functionName: string, args: readonly unknown[], value = 0n): Promise<Hex> {
  if (!walletClient.account || !walletClient.chain) throw new Error('Wallet account and chain are required');
  if (await publicClient.getChainId() !== walletClient.chain.id) throw new Error('Wallet/RPC chain mismatch');
  const { request } = await publicClient.simulateContract({ address, abi, functionName, args, account: walletClient.account, chain: walletClient.chain, value });
  const hash = await walletClient.writeContract(request);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`Transaction reverted: ${hash}`);
  return hash;
}
export class EacClient {
  constructor(readonly publicClient: PublicClient, readonly walletClient: WalletClient, readonly registry: Address, readonly signerRole = ROLE_LIVE_SIGNER) { validateRoles(signerRole); }
  grantAgentRoles(resource: bigint, account: Address, roles = this.signerRole) { validateRoles(roles); return sendContract(this.publicClient, this.walletClient, this.registry, eacAbi, 'grantRoles', [resource, roles, account]); }
  revokeAgentRoles(resource: bigint, account: Address, roles = this.signerRole) { validateRoles(roles); return sendContract(this.publicClient, this.walletClient, this.registry, eacAbi, 'revokeRoles', [resource, roles, account]); }
  hasAgentSignerRole(resource: bigint, account: Address) { return this.publicClient.readContract({ address: this.registry, abi: eacAbi, functionName: 'hasRoles', args: [resource, this.signerRole, account] }); }
  async delegateRolesToChild(resource: bigint, parent: Address, child: Address, roles = ROLE_SET_TEXT) {
    if (this.walletClient.account?.address.toLowerCase() !== parent.toLowerCase()) throw new Error('Delegation must be sent by parent');
    if (!await this.publicClient.readContract({ address: this.registry, abi: eacAbi, functionName: 'hasRoles', args: [resource, adminRoles(roles), parent] })) throw new Error('Parent lacks delegation admin roles');
    return this.grantAgentRoles(resource, child, roles);
  }
}
