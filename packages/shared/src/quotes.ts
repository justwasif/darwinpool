import { z } from 'zod';
import { encodeAbiParameters, decodeAbiParameters, keccak256, stringToHex, verifyTypedData, type Address, type Hex, type LocalAccount } from 'viem';

export const Bytes32Schema = z.templateLiteral(['0x', z.string()]).refine((v) => /^0x[\da-f]{64}$/i.test(v), 'Expected bytes32');
export const SignatureSchema = z.templateLiteral(['0x', z.string()]).refine((v) => /^0x[\da-f]{130}$/i.test(v), 'Expected 65-byte signature');
const uint = (bits: number) => z.bigint().min(0n).max((1n << BigInt(bits)) - 1n);
export const RiskQuoteSchema = z.strictObject({
  agentNode: Bytes32Schema, poolId: Bytes32Schema, toxicityBps: uint(256), expectedSlippageBps: uint(256),
  volatility1hBps: uint(256), recommendedFeePips: z.number().int().min(0).max(0xffffff), validUntil: uint(64), reasoningHash: Bytes32Schema,
});
export type RiskQuote = z.infer<typeof RiskQuoteSchema>;
export const RISK_QUOTE_TYPES = { RiskQuote: [
  { name: 'agentNode', type: 'bytes32' }, { name: 'poolId', type: 'bytes32' },
  { name: 'toxicityBps', type: 'uint256' }, { name: 'expectedSlippageBps', type: 'uint256' },
  { name: 'volatility1hBps', type: 'uint256' }, { name: 'recommendedFeePips', type: 'uint24' },
  { name: 'validUntil', type: 'uint64' }, { name: 'reasoningHash', type: 'bytes32' },
] } as const;
export function riskQuoteDomain(chainId: number, verifyingContract: Address) {
  z.number().int().positive().safe().parse(chainId);
  z.string().regex(/^0x[\da-f]{40}$/i).parse(verifyingContract);
  return { name: 'DarwinPool', version: '1', chainId, verifyingContract } as const;
}
export type RiskQuoteDomain = ReturnType<typeof riskQuoteDomain>;
export async function signRiskQuote(quote: RiskQuote, account: LocalAccount, domain: RiskQuoteDomain): Promise<Hex> {
  return account.signTypedData({ domain, types: RISK_QUOTE_TYPES, primaryType: 'RiskQuote', message: RiskQuoteSchema.parse(quote) });
}
export async function verifyRiskQuote(quote: RiskQuote, signature: Hex, address: Address, domain: RiskQuoteDomain): Promise<boolean> {
  try {
    SignatureSchema.parse(signature);
    const s = BigInt(`0x${signature.slice(66, 130)}`);
    const v = Number.parseInt(signature.slice(130), 16);
    if (s === 0n || s > 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n || (v !== 27 && v !== 28) || /^0x0{40}$/i.test(address)) return false;
    return await verifyTypedData({ address, domain, types: RISK_QUOTE_TYPES, primaryType: 'RiskQuote', message: RiskQuoteSchema.parse(quote), signature });
  } catch { return false; }
}
const hookParameters = [{ type: 'tuple', components: RISK_QUOTE_TYPES.RiskQuote }, { type: 'bytes' }] as const;
export function encodeQuoteHookData(quote: RiskQuote, signature: Hex): Hex {
  return encodeAbiParameters(hookParameters, [RiskQuoteSchema.parse(quote), SignatureSchema.parse(signature)]);
}
export function decodeQuoteHookData(data: Hex): { quote: RiskQuote; signature: Hex } {
  if (data.length !== 834) throw new Error('Hook data must be exactly 416 bytes');
  const [quote, signature] = decodeAbiParameters(hookParameters, data);
  if (encodeQuoteHookData(quote, signature).toLowerCase() !== data.toLowerCase()) throw new Error('Noncanonical hook data');
  return { quote, signature };
}
export const MIN_FEE_PIPS = 500;
export const MAX_FEE_PIPS = 10_000;
export const DEFAULT_FEE_PIPS = 3000;
export function clampFeePips(fee: number): number {
  z.number().int().min(0).max(0xffffff).parse(fee);
  return Math.min(MAX_FEE_PIPS, Math.max(MIN_FEE_PIPS, fee));
}
export const QuoteResponseSchema = z.strictObject({
  agent: z.string().min(1), pool: z.string().min(1), toxicity: z.number().min(0).max(1),
  expectedSlippageBps: z.number().int().nonnegative(), volatility1h: z.number().nonnegative(),
  liquidationRisk: z.record(z.string(), z.json()), recommendedFeePips: z.number().int().min(0).max(0xffffff),
  validUntil: z.number().int().nonnegative().safe(), reasoningHash: Bytes32Schema, signature: SignatureSchema,
});
export type QuoteResponse = z.infer<typeof QuoteResponseSchema>;
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, val]) => `${JSON.stringify(key)}:${canonicalJson(val)}`).join(',')}}`;
}
export function hashCanonical(value: unknown): Hex { return keccak256(stringToHex(canonicalJson(value))); }
