import type { HederaNetwork } from '@darwinpool/shared';
import { z } from 'zod';

export const BLOCKY402_MAINNET_URL = 'https://api.blocky402.com';
export const BLOCKY402_TESTNET_URL = 'https://api.testnet.blocky402.com';

export const X402_USDC_DECIMALS = 6;

export function getDefaultFacilitatorUrl(network: HederaNetwork): string {
  return network === 'mainnet' ? BLOCKY402_MAINNET_URL : BLOCKY402_TESTNET_URL;
}

export function getX402NetworkId(network: HederaNetwork): 'hedera:testnet' | 'hedera:mainnet' {
  return `hedera:${network}`;
}

export function usdcToAtomicString(amountUsdc: number, decimals = X402_USDC_DECIMALS): string {
  if (!Number.isFinite(amountUsdc) || amountUsdc < 0) {
    throw new Error(`Invalid USDC amount: ${amountUsdc}`);
  }
  const atomic = BigInt(Math.round(amountUsdc * 10 ** decimals));
  return atomic.toString();
}

export const X402V2RequirementSchema = z.object({
  scheme: z.literal('exact'),
  network: z.enum(['hedera:testnet', 'hedera:mainnet']),
  asset: z.string().min(1),
  maxAmountRequired: z.string().regex(/^\d+$/),
  amount: z.string().regex(/^\d+$/).optional(),
  payTo: z.string().min(1),
  resource: z.string().min(1),
  description: z.string().min(1),
  mimeType: z.string().default('application/json'),
  maxTimeoutSeconds: z.number().int().positive().default(60),
  extra: z.object({
    feePayer: z.string().optional(),
    facilitatorUrl: z.string().min(1),
    decimals: z.number().int().nonnegative().default(X402_USDC_DECIMALS),
    agent: z.string().optional(),
    priceUsdc: z.number().nonnegative().optional(),
  }),
});

export type X402V2Requirement = z.infer<typeof X402V2RequirementSchema>;

export interface X402PaymentRequiredBody {
  x402Version: 2;
  error: string;
  accepts: X402V2Requirement[];
}

export function buildX402PaymentRequirement(params: {
  network: HederaNetwork;
  asset: string;
  quotePriceUsdc: number;
  payTo: string;
  resource: string;
  description?: string;
  facilitatorUrl?: string;
  feePayer?: string;
  agent?: string;
  decimals?: number;
}): X402V2Requirement {
  const decimals = params.decimals ?? X402_USDC_DECIMALS;
  const atomicStr = usdcToAtomicString(params.quotePriceUsdc, decimals);
  const facilitatorUrl = params.facilitatorUrl ?? getDefaultFacilitatorUrl(params.network);
  return X402V2RequirementSchema.parse({
    scheme: 'exact',
    network: getX402NetworkId(params.network),
    asset: params.asset,
    maxAmountRequired: atomicStr,
    amount: atomicStr,
    payTo: params.payTo,
    resource: params.resource,
    description: params.description ?? `DarwinPool EIP-712 risk quote from ${params.agent ?? params.payTo}`,
    mimeType: 'application/json',
    maxTimeoutSeconds: 60,
    extra: {
      ...(params.feePayer ? { feePayer: params.feePayer } : {}),
      facilitatorUrl,
      decimals,
      ...(params.agent ? { agent: params.agent } : {}),
      priceUsdc: params.quotePriceUsdc,
    },
  });
}

export function buildX402PaymentRequiredResponse(
  requirements: X402V2Requirement[],
  errorMessage = 'X-PAYMENT / PAYMENT-SIGNATURE header is required',
): { body: X402PaymentRequiredBody; headerValue: string } {
  const body: X402PaymentRequiredBody = {
    x402Version: 2,
    error: errorMessage,
    accepts: requirements,
  };
  const headerValue = Buffer.from(JSON.stringify(body), 'utf8').toString('base64');
  return { body, headerValue };
}

export function encodePaymentResponseHeader(payload: {
  success: boolean;
  txId: string;
  network: string;
  payer: string;
  payTo: string;
  amountAtomic: string;
}): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
}

export interface FacilitatorVerifyResponse {
  isValid: boolean;
  invalidReason?: string | undefined;
  payer?: string | undefined;
}

export interface FacilitatorSettleResponse {
  success: boolean;
  txId: string;
  network: string;
  payer: string;
  error?: string | undefined;
}

export interface FacilitatorVerificationAndSettlement {
  payer: string;
  txId: string;
  network: string;
  amountUsdc: number;
  amountAtomic: string;
  asset: string;
  payTo: string;
}

export interface X402FacilitatorClient {
  readonly facilitatorUrl: string;
  verify(paymentHeader: string, requirement: X402V2Requirement): Promise<FacilitatorVerifyResponse>;
  settle(paymentHeader: string, requirement: X402V2Requirement): Promise<FacilitatorSettleResponse>;
  verifyAndSettle(paymentHeader: string, requirement: X402V2Requirement): Promise<FacilitatorVerificationAndSettlement>;
}

export class X402SettlementError extends Error {
  readonly statusCode: number;
  constructor(message: string, statusCode = 402) {
    super(message);
    this.name = 'X402SettlementError';
    this.statusCode = statusCode;
  }
}

export interface Blocky402FacilitatorOptions {
  network?: HederaNetwork | undefined;
  facilitatorUrl?: string | undefined;
  fetcher?: typeof fetch | undefined;
  timeoutMs?: number | undefined;
}

export class Blocky402FacilitatorClient implements X402FacilitatorClient {
  readonly facilitatorUrl: string;
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: Blocky402FacilitatorOptions = {}) {
    const network = options.network ?? 'testnet';
    this.facilitatorUrl = (options.facilitatorUrl ?? getDefaultFacilitatorUrl(network)).replace(/\/+$/, '');
    this.fetcher = options.fetcher ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  async verify(paymentHeader: string, requirement: X402V2Requirement): Promise<FacilitatorVerifyResponse> {
    const decodedPayload = decodePaymentHeaderPayload(paymentHeader);
    const response = await this.fetcher(`${this.facilitatorUrl}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        x402Version: 2,
        paymentHeader,
        paymentPayload: decodedPayload,
        paymentRequirements: requirement,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      return {
        isValid: false,
        invalidReason: `Facilitator /verify returned HTTP ${response.status}${text ? `: ${text}` : ''}`,
      };
    }

    const raw = (await response.json()) as Record<string, unknown>;
    const isValid = Boolean(raw.isValid ?? raw.valid ?? raw.ok);
    const invalidReason =
      typeof raw.invalidReason === 'string'
        ? raw.invalidReason
        : typeof raw.error === 'string'
          ? raw.error
          : undefined;
    const payer = extractPayerFromPayload(raw, decodedPayload);
    return { isValid, invalidReason, payer };
  }

  async settle(paymentHeader: string, requirement: X402V2Requirement): Promise<FacilitatorSettleResponse> {
    const decodedPayload = decodePaymentHeaderPayload(paymentHeader);
    const response = await this.fetcher(`${this.facilitatorUrl}/settle`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        x402Version: 2,
        paymentHeader,
        paymentPayload: decodedPayload,
        paymentRequirements: requirement,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    if (!response.ok) {
      const text = await response.text().catch(() => '');
      return {
        success: false,
        txId: '',
        network: requirement.network,
        payer: extractPayerFromPayload({}, decodedPayload) ?? 'unknown',
        error: `Facilitator /settle returned HTTP ${response.status}${text ? `: ${text}` : ''}`,
      };
    }

    const raw = (await response.json()) as Record<string, unknown>;
    const success = Boolean(raw.success ?? raw.settled ?? raw.ok);
    const txId =
      typeof raw.txId === 'string'
        ? raw.txId
        : typeof raw.transaction === 'string'
          ? raw.transaction
          : typeof raw.txHash === 'string'
            ? raw.txHash
            : typeof raw.transactionId === 'string'
              ? raw.transactionId
              : '';
    const network =
      typeof raw.network === 'string'
        ? raw.network
        : typeof raw.networkId === 'string'
          ? raw.networkId
          : requirement.network;
    const payer = extractPayerFromPayload(raw, decodedPayload) ?? 'unknown';
    const error =
      typeof raw.error === 'string'
        ? raw.error
        : typeof raw.errorReason === 'string'
          ? raw.errorReason
          : undefined;

    return {
      success,
      txId,
      network,
      payer,
      error,
    };
  }

  async verifyAndSettle(
    paymentHeader: string,
    requirement: X402V2Requirement,
  ): Promise<FacilitatorVerificationAndSettlement> {
    const verification = await this.verify(paymentHeader, requirement);
    if (!verification.isValid) {
      throw new X402SettlementError(
        verification.invalidReason ?? 'Payment verification failed at Blocky402 facilitator',
        402,
      );
    }

    const settlement = await this.settle(paymentHeader, requirement);
    if (!settlement.success || !settlement.txId) {
      throw new X402SettlementError(
        settlement.error ?? 'Payment settlement failed at Blocky402 facilitator',
        402,
      );
    }

    const payer = (settlement.payer && settlement.payer !== 'unknown' ? settlement.payer : verification.payer) ?? '';
    if (!payer) {
      throw new X402SettlementError('Facilitator did not return a verified payer identity', 402);
    }

    const decimals = requirement.extra.decimals ?? X402_USDC_DECIMALS;
    const amountUsdc = Number(BigInt(requirement.maxAmountRequired)) / 10 ** decimals;

    return {
      payer,
      txId: settlement.txId,
      network: settlement.network,
      amountUsdc,
      amountAtomic: requirement.maxAmountRequired,
      asset: requirement.asset,
      payTo: requirement.payTo,
    };
  }
}

export function decodePaymentHeaderPayload(paymentHeader: string): Record<string, unknown> {
  const trimmed = paymentHeader.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (typeof parsed === 'object' && parsed !== null) return parsed as Record<string, unknown>;
  } catch {
    // Not direct JSON; try base64 decoding.
  }
  try {
    const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
    const parsed = JSON.parse(decoded) as unknown;
    if (typeof parsed === 'object' && parsed !== null) return parsed as Record<string, unknown>;
  } catch {
    // Raw opaque signature token.
  }
  return { rawSignature: trimmed };
}

function extractPayerFromPayload(
  responseObj: Record<string, unknown>,
  decodedHeader: Record<string, unknown>,
): string | undefined {
  for (const candidate of [
    responseObj.payer,
    responseObj.from,
    responseObj.payerAccountId,
    responseObj.sender,
    decodedHeader.payer,
    decodedHeader.from,
    decodedHeader.payerAccountId,
    (decodedHeader.payload as Record<string, unknown> | undefined)?.payer,
    (decodedHeader.payload as Record<string, unknown> | undefined)?.from,
    (decodedHeader.authorization as Record<string, unknown> | undefined)?.from,
  ]) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return undefined;
}

/**
 * SPEC §0.1 Hard Rule 1:
 * Revenue counts ONLY when it comes from wallets the builder does not control.
 * If payer is in builderControlledAddresses OR query param mode === 'test' (or any non-empty test mode),
 * trafficSource is strictly classified as 'test'.
 */
export function classifyTrafficSource(params: {
  payer: string;
  mode?: string | undefined;
  builderControlledAddresses: readonly string[];
}): 'external' | 'test' {
  const normalizedMode = params.mode?.trim().toLowerCase();
  if (normalizedMode === 'test') {
    return 'test';
  }
  const normalizedPayer = params.payer.trim().toLowerCase();
  if (!normalizedPayer || normalizedPayer === 'unknown') {
    return 'test';
  }
  for (const addr of params.builderControlledAddresses) {
    const clean = addr.trim().toLowerCase();
    if (clean && clean === normalizedPayer) {
      return 'test';
    }
  }
  return 'external';
}

export function parseBuilderAddressesEnv(raw?: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
