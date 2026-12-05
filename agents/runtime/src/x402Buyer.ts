import type { DecisionLogEntry, PnlLedgerEntry } from '@darwinpool/shared';
import { z } from 'zod';

export const BLOCKY402_FACILITATOR_URL = 'https://api.testnet.blocky402.com';
export const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

export class X402BudgetExceededError extends Error {
  override name = 'X402BudgetExceededError';
}
export class X402PaymentRejectedError extends Error {
  override name = 'X402PaymentRejectedError';
}

export const X402RequirementSchema = z.object({
  scheme: z.string().default('exact'),
  network: z.string(),
  maxAmountRequired: z.union([z.string(), z.number()]).optional(),
  amount: z.union([z.string(), z.number()]).optional(),
  asset: z.string(),
  payTo: z.string().min(1),
  resource: z.string().optional(),
  description: z.string().optional(),
  maxTimeoutSeconds: z.number().optional(),
  extra: z.record(z.string(), z.unknown()).optional(),
});
export type X402Requirement = z.infer<typeof X402RequirementSchema>;

export interface ParsedX402Challenge {
  requirement: X402Requirement;
  rawAmountAtomic: bigint;
  decimals: number;
  amountUsdc: number;
}

export interface X402PaymentReceipt {
  paymentSignatureHeader: string;
  txId: string;
  amountUsdc: number;
  asset: string;
  payTo: string;
  chain: string;
}

export interface X402PayerAdapter {
  readonly agentAccountId: string;
  pay(challenge: ParsedX402Challenge): Promise<X402PaymentReceipt>;
}

export interface HcsPnlLogger {
  publishPnlEntry(entry: PnlLedgerEntry): Promise<{ txId: string; sequenceNumber?: string | undefined }>;
}

export interface HcsDecisionLogger {
  publishDecisionEntry(entry: DecisionLogEntry): Promise<{ txId: string; sequenceNumber?: string | undefined }>;
}

export type HcsRuntimeLogger = HcsPnlLogger & HcsDecisionLogger;

export function parseX402Challenge(response: Response, bodyText: string, defaultDecimals = 6): ParsedX402Challenge {
  const headerValue = response.headers.get('payment-required') ?? response.headers.get('x-payment-required');
  let rawObj: unknown;
  if (headerValue) {
    try {
      rawObj = JSON.parse(headerValue);
    } catch {
      rawObj = JSON.parse(Buffer.from(headerValue, 'base64').toString('utf8'));
    }
  } else {
    rawObj = JSON.parse(bodyText);
  }
  const container = rawObj as { accepts?: unknown[]; paymentRequirements?: unknown[]; requirement?: unknown };
  const candidate = Array.isArray(container?.accepts)
    ? container.accepts[0]
    : Array.isArray(container?.paymentRequirements)
      ? container.paymentRequirements[0]
      : (container?.requirement ?? rawObj);
  const requirement = X402RequirementSchema.parse(candidate);
  const rawField = requirement.maxAmountRequired ?? requirement.amount;
  if (rawField === undefined) throw new Error('x402 challenge missing maxAmountRequired/amount');
  const decimals = typeof requirement.extra?.decimals === 'number' ? requirement.extra.decimals : defaultDecimals;
  const rawStr = String(rawField).trim();
  let rawAmountAtomic: bigint;
  let amountUsdc: number;
  if (/^\d+$/.test(rawStr)) {
    rawAmountAtomic = BigInt(rawStr);
    amountUsdc = Number(rawAmountAtomic) / 10 ** decimals;
  } else {
    amountUsdc = Number(rawStr);
    if (!Number.isFinite(amountUsdc) || amountUsdc < 0) throw new Error(`Invalid x402 amount: ${rawStr}`);
    rawAmountAtomic = BigInt(Math.round(amountUsdc * 10 ** decimals));
  }
  return { requirement, rawAmountAtomic, decimals, amountUsdc };
}

export interface X402BuyResult<T = unknown> {
  data: T;
  costUsdc: number;
  txId: string;
  counterparty: string;
  chain: string;
  provider: 'x402' | 'gemini';
}

export interface InferenceAssessment {
  toxicityAdjustment: number;
  feeAdjustmentPips: number;
  confidence: number;
  rationale: string;
}

const InferenceAssessmentSchema = z.object({
  toxicityAdjustment: z.number().min(-0.5).max(0.5),
  feeAdjustmentPips: z.number().int().min(-3000).max(5000),
  confidence: z.number().min(0).max(1).default(0.7),
  rationale: z.string().default(''),
});

const GEMINI_TOKEN_RATES_PER_1M: Record<string, { input: number; output: number }> = {
  'gemini-2.5-pro': { input: 1.25, output: 10.0 },
  'gemini-2.5-flash': { input: 0.3, output: 2.5 },
  'gemini-2.5-flash-lite': { input: 0.1, output: 0.4 },
  'gemini-3-flash-preview': { input: 0.15, output: 0.6 },
  'gemini-3.1-flash-lite': { input: 0.05, output: 0.2 },
};

const GEMINI_404_FALLBACK: Record<string, string> = {
  'gemini-2.5-pro': 'gemini-3-flash-preview',
  'gemini-2.5-flash': 'gemini-3-flash-preview',
  'gemini-2.5-flash-lite': 'gemini-3.1-flash-lite',
};

export interface X402BuyerOptions {
  agent: string;
  payer: X402PayerAdapter;
  hcs: HcsPnlLogger;
  inferenceUrl?: string | undefined;
  dataUrl?: string | undefined;
  geminiApiKey?: string | undefined;
  geminiBaseUrl?: string | undefined;
  builderAddresses?: readonly string[] | undefined;
  trafficSource?: 'external' | 'test' | undefined;
  epochId?: string | undefined;
  fetcher?: typeof fetch | undefined;
  now?: (() => number) | undefined;
}

export class X402Buyer {
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly builders: Set<string>;
  private readonly trafficSource: 'external' | 'test';

  constructor(private readonly options: X402BuyerOptions) {
    if (!options.agent.trim()) throw new Error('agent is required');
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? Date.now;
    this.builders = new Set((options.builderAddresses ?? []).map((a) => a.toLowerCase()));
    this.trafficSource = options.trafficSource ?? 'external';
  }

  async buyResource<T = unknown>(params: {
    url: string;
    category: 'inference' | 'data';
    maxBudgetUsdc: number;
    method?: 'GET' | 'POST';
    body?: unknown;
    headers?: Record<string, string>;
  }): Promise<X402BuyResult<T>> {
    const init: RequestInit = {
      method: params.method ?? (params.body === undefined ? 'GET' : 'POST'),
      headers: {
        ...(params.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...params.headers,
      },
      ...(params.body === undefined ? {} : { body: JSON.stringify(params.body) }),
      signal: AbortSignal.timeout(20_000),
    };
    const first = await this.fetcher(params.url, init);
    if (first.status !== 402) {
      if (!first.ok) throw new Error(`x402 resource HTTP ${first.status}`);
      return {
        data: (await first.json()) as T,
        costUsdc: 0,
        txId: 'free',
        counterparty: new URL(params.url).host,
        chain: 'hedera',
        provider: 'x402',
      };
    }

    const challenge = parseX402Challenge(first, await first.text());
    if (this.builders.has(challenge.requirement.payTo.toLowerCase())) {
      throw new X402PaymentRejectedError(`Refusing builder-controlled x402 seller ${challenge.requirement.payTo}`);
    }
    if (challenge.amountUsdc > params.maxBudgetUsdc) {
      throw new X402BudgetExceededError(
        `x402 challenge cost ${challenge.amountUsdc} USDC exceeds max budget ${params.maxBudgetUsdc} USDC`,
      );
    }

    const receipt = await this.options.payer.pay(challenge);
    const retryHeaders: Record<string, string> = {
      ...(params.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...params.headers,
      'PAYMENT-SIGNATURE': receipt.paymentSignatureHeader,
      'X-PAYMENT': receipt.paymentSignatureHeader,
    };
    const second = await this.fetcher(params.url, { ...init, headers: retryHeaders });
    if (!second.ok) {
      throw new X402PaymentRejectedError(`x402 paid retry failed with HTTP ${second.status}`);
    }
    const data = (await second.json()) as T;
    await this.options.hcs.publishPnlEntry({
      version: 1,
      agent: this.options.agent,
      kind: 'cost',
      category: params.category,
      amount: receipt.amountUsdc,
      asset: 'USDC',
      counterparty: receipt.payTo,
      txId: receipt.txId,
      chain: receipt.chain,
      ts: this.now(),
      trafficSource: this.trafficSource,
      ...(this.options.epochId ? { epochId: this.options.epochId } : {}),
    });
    return {
      data,
      costUsdc: receipt.amountUsdc,
      txId: receipt.txId,
      counterparty: receipt.payTo,
      chain: receipt.chain,
      provider: 'x402',
    };
  }

  async buyDataFeed<T = unknown>(maxBudgetUsdc: number, queryParams?: Record<string, string>): Promise<X402BuyResult<T>> {
    const baseUrl = this.options.dataUrl ?? process.env.X402_DATA_URL;
    if (!baseUrl) throw new Error('X402_DATA_URL is required for buyDataFeed');
    const url = new URL(baseUrl);
    for (const [k, v] of Object.entries(queryParams ?? {})) url.searchParams.set(k, v);
    return this.buyResource<T>({ url: url.toString(), category: 'data', maxBudgetUsdc, method: 'GET' });
  }

  async buyInference(params: {
    model: string;
    prompt: string;
    maxBudgetUsdc: number;
  }): Promise<X402BuyResult<InferenceAssessment>> {
    const inferenceUrl = this.options.inferenceUrl ?? process.env.X402_INFERENCE_URL;
    if (inferenceUrl) {
      const res = await this.buyResource<unknown>({
        url: inferenceUrl,
        category: 'inference',
        maxBudgetUsdc: params.maxBudgetUsdc,
        method: 'POST',
        body: { model: params.model, prompt: params.prompt },
      });
      return { ...res, data: parseInferencePayload(res.data) };
    }

    const apiKey = this.options.geminiApiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey) throw new Error('Neither X402_INFERENCE_URL nor GEMINI_API_KEY is configured');
    const baseUrl = this.options.geminiBaseUrl ?? GEMINI_API_BASE_URL;
    const geminiRequest = (model: string): Promise<Response> =>
      this.fetcher(`${baseUrl}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: params.prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0.1 },
        }),
        signal: AbortSignal.timeout(20_000),
      });

    let effectiveModel = params.model;
    let response = await geminiRequest(effectiveModel);
    if (response.status === 404 && GEMINI_404_FALLBACK[params.model]) {
      await response.body?.cancel().catch(() => {});
      effectiveModel = GEMINI_404_FALLBACK[params.model]!;
      response = await geminiRequest(effectiveModel);
    }
    if (!response.ok) throw new Error(`Gemini REST HTTP ${response.status}`);
    const body = (await response.json()) as {
       responseId?: string;
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    };
    const text = extractGeminiText(body.candidates?.[0]?.content?.parts);
    const promptTokens = body.usageMetadata?.promptTokenCount ?? Math.ceil(params.prompt.length / 4);
    const outputTokens = body.usageMetadata?.candidatesTokenCount ?? Math.ceil(text.length / 4);
    const rate = GEMINI_TOKEN_RATES_PER_1M[effectiveModel] ?? { input: 0.5, output: 2.0 };
    const costUsdc = Number(((promptTokens * rate.input + outputTokens * rate.output) / 1_000_000).toFixed(8));
    if (costUsdc > params.maxBudgetUsdc) {
      throw new X402BudgetExceededError(`Gemini inference cost ${costUsdc} USDC exceeds cap ${params.maxBudgetUsdc}`);
    }
    const txId = body.responseId ?? `gemini-${this.now()}`;
    await this.options.hcs.publishPnlEntry({
      version: 1,
      agent: this.options.agent,
      kind: 'cost',
      category: 'inference',
      amount: costUsdc,
      asset: 'USDC',
      counterparty: 'google-gemini-api',
      txId,
      chain: 'offchain-gemini',
      ts: this.now(),
      trafficSource: this.trafficSource,
      ...(this.options.epochId ? { epochId: this.options.epochId } : {}),
    });
    return {
      data: parseInferencePayload(JSON.parse(text)),
      costUsdc,
      txId,
      counterparty: 'google-gemini-api',
      chain: 'offchain-gemini',
      provider: 'gemini',
    };
  }
}

function extractGeminiText(parts: Array<{ text?: string }> | undefined): string {
  const raw = parts?.map((p) => p.text ?? '').join('') || '{}';
  return stripJsonFences(raw);
}

function stripJsonFences(text: string): string {
  let out = text.trim();
  const fenced = out.match(/^```(?:json|JSON)?\s*\n?([\s\S]*?)\n?\s*```$/);
  if (fenced?.[1]) out = fenced[1].trim();
  else if (out.startsWith('```')) {
    out = out.replace(/^```(?:json|JSON)?/, '').replace(/```$/, '').trim();
  }
  if (out.startsWith('[')) {
    try {
      const arr: unknown = JSON.parse(out);
      if (Array.isArray(arr)) out = JSON.stringify(arr[0] ?? {});
    } catch {
      /* leave as-is; parseInferencePayload reports the real error */
    }
  }
  return out;
}

function parseInferencePayload(raw: unknown): InferenceAssessment {
  if (typeof raw === 'object' && raw !== null && 'output' in raw) {
    return InferenceAssessmentSchema.parse((raw as { output: unknown }).output);
  }
  return InferenceAssessmentSchema.parse(raw);
}
