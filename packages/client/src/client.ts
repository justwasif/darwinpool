import {
  QuoteResponseSchema,
  encodeQuoteHookData,
  riskQuoteDomain,
  verifyRiskQuote,
  type QuoteResponse,
  type RiskQuote,
} from '@darwinpool/shared';
import type { Address, Hex } from 'viem';

export interface X402Requirement {
  scheme: string;
  network: string;
  asset: string;
  amount?: string;
  maxAmountRequired?: string;
  payTo: string;
  resource?: string;
  extra?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface PaymentResult {
  /** Value for the PAYMENT-SIGNATURE header. */
  paymentSignature: string;
  txId?: string;
  payer?: string;
}

export type X402Payer = (requirement: X402Requirement, ctx: { resource: string }) => Promise<PaymentResult>;

export interface VerifyOptions {
  chainId: number;
  hookAddress: Address;
  /** Address of the agent signer; if omitted the signature is not verified. */
  signer?: Address;
  agentNode: Hex;
  poolId: Hex;
}

export interface DarwinPoolClientOptions {
  gatewayUrl: string;
  payer?: X402Payer;
  /** Maximum USDC (decimal units) the client will pay for one quote. */
  maxSpendUsdc?: number;
  usdcDecimals?: number;
  fetch?: typeof fetch;
  verify?: VerifyOptions;
}

export interface RiskQuoteParams {
  pool: string;
  side: 'buy' | 'sell';
  size: number;
  agent?: string;
  mode?: string;
}

export interface FeedbackParams {
  agent: string;
  counterparty: string;
  score: number;
  comment?: string;
  quoteTxId?: string;
  reasoningHash?: Hex;
}

export interface PaymentReceipt {
  paid: boolean;
  amountUsdc: number;
  txId?: string;
  payer?: string;
  response?: unknown;
}

export interface RiskQuoteResult {
  quote: QuoteResponse;
  paymentReceipt: PaymentReceipt;
  hookData?: Hex;
}

export class SpendCapError extends Error {
  constructor(public readonly requested: number, public readonly cap: number) {
    super(`Quote price ${requested} USDC exceeds maxSpendUsdc cap ${cap}`);
    this.name = 'SpendCapError';
  }
}

function decodeB64Json(value: string | null): unknown {
  if (!value) return undefined;
  try {
    return JSON.parse(Buffer.from(value, 'base64').toString('utf8'));
  } catch {
    return undefined;
  }
}

export class DarwinPoolClient {
  private readonly gatewayUrl: string;
  private readonly f: typeof fetch;

  constructor(private readonly opts: DarwinPoolClientOptions) {
    this.gatewayUrl = opts.gatewayUrl.replace(/\/+$/, '');
    this.f = opts.fetch ?? fetch;
  }

  async getRiskQuote(params: RiskQuoteParams): Promise<RiskQuoteResult> {
    const url = new URL(`${this.gatewayUrl}/v1/quote`);
    url.searchParams.set('pool', params.pool);
    url.searchParams.set('side', params.side);
    url.searchParams.set('size', String(params.size));
    if (params.agent) url.searchParams.set('agent', params.agent);
    if (params.mode) url.searchParams.set('mode', params.mode);

    let res = await this.f(url.toString());
    let receipt: PaymentReceipt = { paid: false, amountUsdc: 0 };

    if (res.status === 402) {
      const body: unknown = await res.json().catch(() => undefined);
      const challenge = (body ?? decodeB64Json(res.headers.get('PAYMENT-REQUIRED'))) as
        | { accepts?: X402Requirement[] }
        | undefined;
      const requirement = challenge?.accepts?.[0];
      if (!requirement) throw new Error('402 response carried no x402 payment requirements');
      const decimals = this.opts.usdcDecimals ?? 6;
      const atomic = requirement.amount ?? requirement.maxAmountRequired;
      if (atomic === undefined) throw new Error('x402 requirement has no amount');
      const amountUsdc = Number(atomic) / 10 ** decimals;
      const cap = this.opts.maxSpendUsdc;
      if (cap !== undefined && amountUsdc > cap) throw new SpendCapError(amountUsdc, cap);
      if (!this.opts.payer) throw new Error('Payment required but no x402 payer configured');

      const pay = await this.opts.payer(requirement, { resource: url.toString() });
      res = await this.f(url.toString(), { headers: { 'PAYMENT-SIGNATURE': pay.paymentSignature } });
      const settled = decodeB64Json(res.headers.get('PAYMENT-RESPONSE')) as
        | { txId?: string; payer?: string }
        | undefined;
      const txId = settled?.txId ?? pay.txId;
      const payer = settled?.payer ?? pay.payer;
      receipt = {
        paid: true,
        amountUsdc,
        ...(txId !== undefined ? { txId } : {}),
        ...(payer !== undefined ? { payer } : {}),
        ...(settled !== undefined ? { response: settled } : {}),
      };
    }

    if (!res.ok) throw new Error(`Quote request failed: HTTP ${res.status}`);
    const quote = QuoteResponseSchema.parse(await res.json());
    const hookData = await this.buildHookData(quote);
    return { quote, paymentReceipt: receipt, ...(hookData !== undefined ? { hookData } : {}) };
  }

  private async buildHookData(quote: QuoteResponse): Promise<Hex | undefined> {
    const v = this.opts.verify;
    if (!v) return undefined;
    const risk: RiskQuote = {
      agentNode: v.agentNode,
      poolId: v.poolId,
      toxicityBps: BigInt(Math.round(quote.toxicity * 10_000)),
      expectedSlippageBps: BigInt(quote.expectedSlippageBps),
      volatility1hBps: BigInt(Math.round(quote.volatility1h)),
      recommendedFeePips: quote.recommendedFeePips,
      validUntil: BigInt(quote.validUntil),
      reasoningHash: quote.reasoningHash,
    };
    const sig = quote.signature as Hex;
    if (v.signer) {
      const ok = await verifyRiskQuote(risk, sig, v.signer, riskQuoteDomain(v.chainId, v.hookAddress));
      if (!ok) throw new Error('Quote EIP-712 signature verification failed');
    }
    return encodeQuoteHookData(risk, sig);
  }

  async submitFeedback(params: FeedbackParams): Promise<unknown> {
    const res = await this.f(`${this.gatewayUrl}/v1/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params),
    });
    if (!res.ok) throw new Error(`Feedback request failed: HTTP ${res.status}`);
    return res.json();
  }

  async discoverFleet(): Promise<{ agentCard: unknown; ucp: unknown }> {
    const get = async (p: string): Promise<unknown> => {
      const res = await this.f(`${this.gatewayUrl}${p}`);
      if (!res.ok) throw new Error(`Discovery ${p} failed: HTTP ${res.status}`);
      return res.json();
    };
    const [agentCard, ucp] = await Promise.all([
      get('/.well-known/agent-card.json'),
      get('/.well-known/ucp.json'),
    ]);
    return { agentCard, ucp };
  }
}
