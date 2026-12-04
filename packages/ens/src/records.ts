import { z } from 'zod';
import { canonicalJson } from '@darwinpool/shared';
import { concatHex, decodeAbiParameters, encodeAbiParameters, getAddress, hashTypedData, isAddress, namehash, numberToHex, parseAbi, size, slice, verifyTypedData, zeroAddress, type Address, type Hex, type LocalAccount, type PublicClient } from 'viem';

const addressSchema = z.custom<Address>((v) => typeof v === 'string' && isAddress(v));
const hexSchema = z.custom<Hex>((v) => typeof v === 'string' && /^0x(?:[\da-f]{2})*$/i.test(v));
const chainSchema = z.bigint().positive().max((1n << 256n) - 1n);
export function encodeInteroperableAddress(chainId: bigint, address?: Address): Hex {
  chainSchema.parse(chainId);
  if (address !== undefined) addressSchema.parse(address);
  const hex = chainId.toString(16);
  const chain = `0x${hex.length % 2 ? `0${hex}` : hex}` as Hex;
  return concatHex(['0x00010000', numberToHex(size(chain), { size: 1 }), chain, address === undefined ? '0x00' : '0x14', address?.toLowerCase() as Hex ?? '0x']);
}
function parseInteroperableAddress(data: Hex, offset: number) {
  hexSchema.parse(data);
  if (size(data) < offset + 7 || slice(data, offset, offset + 4) !== '0x00010000') throw new Error('Unsupported ERC-7930 version or chain type');
  const length = Number(BigInt(slice(data, offset + 4, offset + 5)));
  if (length === 0 || length > 32 || size(data) < offset + 6 + length) throw new Error('Invalid chain reference');
  const chain = slice(data, offset + 5, offset + 5 + length);
  if (slice(chain, 0, 1) === '0x00') throw new Error('Noncanonical chain reference');
  const addressLength = Number(BigInt(slice(data, offset + 5 + length, offset + 6 + length)));
  if (addressLength !== 0 && addressLength !== 20) throw new Error('Invalid EVM address length');
  const end = offset + 6 + length + addressLength;
  if (end > size(data)) throw new Error('Truncated ERC-7930 entry');
  const address = addressLength === 0 ? undefined : getAddress(slice(data, offset + 6 + length, end));
  return { chainId: chainSchema.parse(BigInt(chain)), address, end };
}
export function decodeInteroperableAddress(data: Hex) {
  const { end, ...entry } = parseInteroperableAddress(data, 0);
  if (end !== size(data)) throw new Error('Trailing ERC-7930 bytes');
  return entry;
}
export function registrationKey(chainId: bigint, registry: Address, agentId: string | bigint): string {
  const id = String(agentId);
  if (!id || /[\[\]]/.test(id)) throw new Error('Invalid registry agent ID');
  return `agent-registration[${encodeInteroperableAddress(chainId, registry)}][${id}]`;
}
export const AgentEndpointsSchema = z.strictObject({ mcp: z.url(), a2a: z.url(), x402: z.url(), context: z.string().min(1), uaid: z.string().regex(/^uaid:/) });
export type AgentEndpoints = z.infer<typeof AgentEndpointsSchema>;
export function encodeAgentEndpoints(input: AgentEndpoints): Record<string, string> {
  const v = AgentEndpointsSchema.parse(input);
  return { 'agent-endpoint[mcp]': v.mcp, 'agent-endpoint[a2a]': v.a2a, 'agent-endpoint[x402]': v.x402, 'agent-context': v.context, 'agent-uaid': v.uaid };
}
export function verifyAgentEndpoints(records: Record<string, string>): boolean {
  return AgentEndpointsSchema.safeParse({ mcp: records['agent-endpoint[mcp]'], a2a: records['agent-endpoint[a2a]'], x402: records['agent-endpoint[x402]'], context: records['agent-context'], uaid: records['agent-uaid'] }).success;
}
export const CONSENT_TYPES = { Consent: [{ name: 'node', type: 'bytes32' }, { name: 'accountChainId', type: 'uint256' }, { name: 'account', type: 'address' }, { name: 'expiresAt', type: 'uint256' }] } as const;
export interface AccountConsent { node: Hex; accountChainId: bigint; account: Address; expiresAt: bigint }
export const MAX_CONSENT_WINDOW = 2n * 365n * 24n * 60n * 60n;
export function consentTypedData(consent: AccountConsent, recordsChainId: number) {
  z.number().int().positive().safe().parse(recordsChainId);
  z.string().regex(/^0x[\da-f]{64}$/i).parse(consent.node);
  addressSchema.parse(consent.account); chainSchema.parse(consent.accountChainId); chainSchema.parse(consent.expiresAt);
  return { domain: { name: 'ENS Name Owned Accounts', version: '1', chainId: recordsChainId }, types: CONSENT_TYPES, primaryType: 'Consent', message: consent } as const;
}
export async function signAccountConsent(consent: AccountConsent, recordsChainId: number, account: LocalAccount): Promise<Hex> {
  if (account.address.toLowerCase() !== consent.account.toLowerCase()) throw new Error('Consent signer mismatch');
  return account.signTypedData(consentTypedData(consent, recordsChainId));
}
export async function verifyAccountConsent(consent: AccountConsent, signature: Hex, recordsChainId: number, accountClient: PublicClient, now = BigInt(Math.floor(Date.now() / 1000))): Promise<boolean> {
  try {
    if (consent.expiresAt <= now || consent.expiresAt > now + MAX_CONSENT_WINDOW || signature === '0x' || consent.account.toLowerCase() === zeroAddress) return false;
    const typedData = consentTypedData(consent, recordsChainId);
    if (await accountClient.getChainId() !== Number(consent.accountChainId)) return false;
    const code = await accountClient.getCode({ address: consent.account });
    if (code && code !== '0x') {
      return await accountClient.readContract({ address: consent.account, abi: parseAbi(['function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)']), functionName: 'isValidSignature', args: [hashTypedData(typedData), signature] }) === '0x1626ba7e';
    }
    return await verifyTypedData({ ...typedData, address: consent.account, signature });
  } catch { return false; }
}
export const accountListKey = (chainId: bigint) => `accounts[${chainSchema.parse(chainId)}]`;
export const accountProofKey = (chainId: bigint, account: Address) => `${accountListKey(chainId)}[${addressSchema.parse(account).toLowerCase()}]`;
export function encodeOwnedAccounts(accounts: readonly Address[]): Hex {
  accounts.forEach((a) => addressSchema.parse(a));
  if (new Set(accounts.map((a) => a.toLowerCase())).size !== accounts.length) throw new Error('Duplicate owned account');
  return encodeAbiParameters(accounts.map(() => ({ type: 'address' })), [...accounts]);
}
export function decodeOwnedAccounts(data: Hex): readonly Address[] {
  hexSchema.parse(data);
  if (size(data) % 32 !== 0) throw new Error('Invalid account words');
  const accounts = decodeAbiParameters(Array.from({ length: size(data) / 32 }, () => ({ type: 'address' } as const)), data) as Address[];
  if (encodeOwnedAccounts(accounts).toLowerCase() !== data.toLowerCase()) throw new Error('Noncanonical accounts');
  return accounts;
}
export function encodeAccountProof(expiresAt: bigint, signature: Hex): Hex { chainSchema.parse(expiresAt); hexSchema.parse(signature); if (signature === '0x') throw new Error('Empty signature'); return encodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], [expiresAt, signature]); }
export function decodeAccountProof(data: Hex) {
  const [expiresAt, signature] = decodeAbiParameters([{ type: 'uint256' }, { type: 'bytes' }], data);
  if (encodeAccountProof(expiresAt, signature).toLowerCase() !== data.toLowerCase()) throw new Error('Noncanonical proof');
  return { expiresAt, signature };
}
export interface PaymentPreference { chainId: bigint; address?: Address }
export function encodePaymentPreferences(entries: readonly PaymentPreference[]): Hex {
  const encoded = entries.map((e) => encodeInteroperableAddress(e.chainId, e.address));
  if (new Set(encoded).size !== encoded.length) throw new Error('Duplicate payment preference');
  return concatHex(encoded);
}
export function decodePaymentPreferences(data: Hex): PaymentPreference[] {
  hexSchema.parse(data); const entries: PaymentPreference[] = []; let offset = 0;
  while (offset < size(data)) { const entry = parseInteroperableAddress(data, offset); entries.push(entry.address ? { chainId: entry.chainId, address: entry.address } : { chainId: entry.chainId }); offset = entry.end; }
  return entries;
}
export function darwinPaymentPreferences(hederaChainId: 295n | 296n, usdc: Address) { return encodePaymentPreferences([{ chainId: hederaChainId, address: usdc }, { chainId: 11155111n }]); }
export const DarwinRecordsSchema = z.strictObject({ status: z.enum(['alive', 'pruned']), generation: z.number().int().nonnegative(), parent: z.string(), genome: z.strictObject({ hash: z.string().regex(/^0x[\da-f]{64}$/i), url: z.url() }), pnl: z.strictObject({ netMargin: z.string().regex(/^-?\d+(\.\d+)?$/), hcsUrl: z.url() }) });
export type DarwinRecords = z.infer<typeof DarwinRecordsSchema>;
export function encodeDarwinRecords(input: DarwinRecords): Record<string, string> {
  const v = DarwinRecordsSchema.parse(input);
  return { 'darwinpool.status': v.status, 'darwinpool.generation': String(v.generation), 'darwinpool.parent': v.parent, 'darwinpool.genome': canonicalJson(v.genome), 'darwinpool.pnl': canonicalJson(v.pnl) };
}
export interface Registration { chainId: bigint; registry: Address; agentId: bigint; owner: Address; uri: string }
export const identityRegistryAbi = parseAbi(['function ownerOf(uint256 tokenId) view returns (address)', 'function tokenURI(uint256 tokenId) view returns (string)']);
export async function verifyAgentRegistration(name: string, records: Record<string, string>, registration: Registration, client: PublicClient, readMetadata: (uri: string) => Promise<{ services?: { name: string; endpoint: string }[] }>): Promise<boolean> {
  try {
    if (!records[registrationKey(registration.chainId, registration.registry, registration.agentId)] || await client.getChainId() !== Number(registration.chainId)) return false;
    const [owner, uri] = await Promise.all([client.readContract({ address: registration.registry, abi: identityRegistryAbi, functionName: 'ownerOf', args: [registration.agentId] }), client.readContract({ address: registration.registry, abi: identityRegistryAbi, functionName: 'tokenURI', args: [registration.agentId] })]);
    if (owner.toLowerCase() !== registration.owner.toLowerCase() || !uri || uri !== registration.uri) return false;
    const metadata = await readMetadata(uri);
    return metadata.services?.some((s) => s.name === 'ENS' && namehash(s.endpoint) === namehash(name)) ?? false;
  } catch { return false; }
}
