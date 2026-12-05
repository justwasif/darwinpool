import type {
  GuardrailEngine,
  GuardrailEvaluationResult,
  PendingGuardrailAction,
  PriceQuoteResult,
  SaucerSwapV2Hedger,
  SwapExecutionReceipt,
} from '@darwinpool/runtime';
import {
  Bytes32Schema,
  hashCanonical,
  ReputationEntrySchema,
  type AgentGenome,
  type HederaNetwork,
  type PnlLedgerEntry,
  type ReputationEntry,
} from '@darwinpool/shared';
import { Hono } from 'hono';
import { keccak256, stringToHex, type Address, type Hex } from 'viem';
import { z } from 'zod';
import {
  buildFleetAgentCard,
  buildPerAgentCard,
  buildUcpManifest,
  type DiscoveryConfig,
  type GatewayAgentDescriptor,
} from './discovery.js';
import {
  Blocky402FacilitatorClient,
  buildX402PaymentRequiredResponse,
  buildX402PaymentRequirement,
  classifyTrafficSource,
  encodePaymentResponseHeader,
  getDefaultFacilitatorUrl,
  X402SettlementError,
  type X402FacilitatorClient,
} from './facilitator.js';

export interface GatewayHcsPublisher {
  publishPnlEntry(entry: PnlLedgerEntry): Promise<{ txId: string; sequenceNumber?: string | undefined }>;
  publishReputationEntry(entry: ReputationEntry): Promise<{ txId: string; sequenceNumber?: string | undefined }>;
  publishDecisionEntry?: (entry: unknown) => Promise<{ txId: string; sequenceNumber?: string | undefined }>;
}

export interface Erc8004ReputationAdapter {
  giveFeedback(
    agentId: bigint,
    value: bigint,
    valueDecimals: number,
    tag1: string,
    tag2: string,
    endpoint: string,
    feedbackUri: string,
    feedbackHash: Hex,
  ): Promise<{ hash: Hex }>;
}

export interface GatewayAgentRuntimeAdapter {
  readonly label: string;
  readonly ensName: string;
  status: 'alive' | 'pruned';
  readonly genome: AgentGenome;
  readonly hederaAccountId: string;
  readonly evmSignerAddress: Address;
  readonly erc8004AgentId?: string | number | bigint | undefined;
  readonly hcs14Uaid?: string | undefined;
  netMargin?: number | undefined;
  getQuotePriceUsdc(): number;
  priceQuote(params: { poolId: Hex; side: 'buy' | 'sell'; size: number }): Promise<PriceQuoteResult>;
  readonly guardrails?: Pick<
    GuardrailEngine,
    'listPendingActions' | 'getPendingAction' | 'getApprovalMessage' | 'approveAction' | 'getEpochSpentUsdc' | 'getEpochId'
  > | undefined;
  readonly hedger?: Pick<SaucerSwapV2Hedger, 'executeAfterApproval' | 'getOrder' | 'listOrders'> | undefined;
  approveAndExecuteGuardrail?: (
    actionId: string,
    opts: { signature?: Hex | undefined; approvedByAdminKey?: boolean | undefined },
  ) => Promise<{
    evaluation: GuardrailEvaluationResult;
    swapReceipt?: SwapExecutionReceipt | undefined;
  }>;
}

export interface GatewayDependencies {
  network?: HederaNetwork | undefined;
  port?: number | undefined;
  baseUrl?: string | undefined;
  mcpUrl?: string | undefined;
  webUrl?: string | undefined;
  fleetDomain?: string | undefined;
  agentDirectoryUrl?: string | undefined;
  usdcAsset?: string | undefined;
  feePayer?: string | undefined;
  facilitator?: X402FacilitatorClient | undefined;
  facilitatorUrl?: string | undefined;
  agents: readonly GatewayAgentRuntimeAdapter[];
  hcs: GatewayHcsPublisher;
  erc8004Reputation?: Erc8004ReputationAdapter | undefined;
  builderControlledAddresses?: readonly string[] | undefined;
  adminApiKey?: string | undefined;
  humanApprovalSignerAddress?: Address | undefined;
  epochId?: string | undefined;
  now?: (() => number) | undefined;
}

const QuoteQuerySchema = z.object({
  pool: z.string().min(1),
  side: z.enum(['buy', 'sell']),
  size: z.coerce.number().positive().finite(),
  agent: z.string().min(1).optional(),
  mode: z.string().optional(),
});

const FeedbackBodySchema = z.object({
  agent: z.string().min(1),
  counterparty: z.string().min(1),
  score: z.number().finite(),
  comment: z.string().optional(),
  quoteTxId: z.string().min(1).optional(),
  reasoningHash: Bytes32Schema.optional(),
});

const GuardrailApproveBodySchema = z.object({
  signature: z
    .string()
    .regex(/^0x[\da-fA-F]+$/)
    .optional(),
  apiKey: z.string().min(1).optional(),
});

export function normalizePoolId(pool: string): Hex {
  const trimmed = pool.trim();
  if (/^0x[\da-fA-F]{64}$/.test(trimmed)) {
    return trimmed.toLowerCase() as Hex;
  }
  return keccak256(stringToHex(trimmed));
}

export function toAgentDescriptor(agent: GatewayAgentRuntimeAdapter): GatewayAgentDescriptor {
  return {
    label: agent.label,
    ensName: agent.ensName,
    status: agent.status,
    genome: agent.genome,
    quotePriceUsdc: agent.getQuotePriceUsdc(),
    hederaAccountId: agent.hederaAccountId,
    evmSignerAddress: agent.evmSignerAddress,
    erc8004AgentId: agent.erc8004AgentId,
    hcs14Uaid: agent.hcs14Uaid,
    netMargin: agent.netMargin,
  };
}

export function findAgentByIdentifier(
  agents: readonly GatewayAgentRuntimeAdapter[],
  query: string,
): GatewayAgentRuntimeAdapter | undefined {
  const key = query.trim().toLowerCase();
  return agents.find(
    (a) =>
      a.label.toLowerCase() === key ||
      a.ensName.toLowerCase() === key ||
      a.genome.id.toLowerCase() === key ||
      a.genome.name.toLowerCase() === key,
  );
}

export function selectTargetAgent(
  agents: readonly GatewayAgentRuntimeAdapter[],
  requestedAgent?: string,
): { agent?: GatewayAgentRuntimeAdapter; pruned?: GatewayAgentRuntimeAdapter; notFound?: boolean } {
  if (requestedAgent) {
    const found = findAgentByIdentifier(agents, requestedAgent);
    if (!found) return { notFound: true };
    if (found.status === 'pruned') return { pruned: found };
    return { agent: found };
  }

  const alive = agents.filter((a) => a.status === 'alive');
  if (alive.length === 0) return { notFound: true };

  // Prefer highest netMargin if tracked; otherwise lowest quotePriceUsdc, breaking ties by order.
  const sorted = [...alive].sort((a, b) => {
    const marginA = a.netMargin ?? 0;
    const marginB = b.netMargin ?? 0;
    if (marginA !== marginB) return marginB - marginA;
    return a.getQuotePriceUsdc() - b.getQuotePriceUsdc();
  });
  const chosen = sorted[0];
  return chosen ? { agent: chosen } : { notFound: true };
}

export function createGatewayApp(deps: GatewayDependencies): Hono {
  const app = new Hono();
  const network: HederaNetwork = deps.network ?? 'testnet';
  const port = deps.port ?? 3411;
  const baseUrl = (deps.baseUrl ?? `http://localhost:${port}`).replace(/\/+$/, '');
  const facilitator =
    deps.facilitator ??
    new Blocky402FacilitatorClient({
      network,
      facilitatorUrl: deps.facilitatorUrl,
    });
  const facilitatorUrl = facilitator.facilitatorUrl ?? getDefaultFacilitatorUrl(network);
  const usdcAsset = deps.usdcAsset ?? (network === 'mainnet' ? '0.0.456858' : '0.0.429274');
  const fleetDomain = deps.fleetDomain ?? 'fleet.darwinpool.eth';
  const builderAddresses = deps.builderControlledAddresses ?? [];
  const now = deps.now ?? Date.now;

  const discoveryConfig: DiscoveryConfig = {
    baseUrl,
    mcpUrl: deps.mcpUrl,
    webUrl: deps.webUrl,
    network,
    facilitatorUrl,
    usdcAsset,
    feePayer: deps.feePayer,
    fleetDomain,
    agentDirectoryUrl: deps.agentDirectoryUrl,
  };

  // Landing: GET / lists what this gateway sells and where to start.
  app.get('/', (c) =>
    c.json({
      service: 'DarwinPool x402 gateway',
      description:
        'AI agents named under fleet.darwinpool.eth sell signed risk quotes over x402, paid in USDC on Hedera to each agent\'s own account.',
      network: `hedera:${network}`,
      facilitatorUrl,
      usdcAsset,
      agents: deps.agents.map((a) => ({
        label: a.label,
        ensName: a.ensName,
        status: a.status,
        hederaAccountId: a.hederaAccountId,
        quotePriceUsdc: a.getQuotePriceUsdc(),
      })),
      endpoints: {
        quote: `${baseUrl}/v1/quote?pool=<poolId>&side=<buy|sell>&size=<amount>&agent=<label>`,
        agents: `${baseUrl}/v1/agents`,
        agentCard: `${baseUrl}/.well-known/agent-card.json`,
        ucpManifest: `${baseUrl}/.well-known/ucp.json`,
        feedback: `${baseUrl}/v1/feedback`,
        health: `${baseUrl}/health`,
      },
      ...(deps.webUrl ? { dashboard: deps.webUrl } : {}),
    }),
  );

  // Operational endpoint: GET /health
  app.get('/health', (c) => {
    const activeAgentCount = deps.agents.filter((a) => a.status === 'alive').length;
    return c.json({
      ok: true,
      network,
      x402Network: `hedera:${network}`,
      activeAgentCount,
      totalAgentCount: deps.agents.length,
      facilitatorUrl,
      port,
    });
  });

  // Operational endpoint: GET /v1/agents
  app.get('/v1/agents', (c) => {
    const items = deps.agents.map((a) => ({
      label: a.label,
      ensName: a.ensName,
      status: a.status,
      quotePriceUsdc: a.getQuotePriceUsdc(),
      hederaAccountId: a.hederaAccountId,
      evmSignerAddress: a.evmSignerAddress,
      erc8004AgentId: a.erc8004AgentId !== undefined ? String(a.erc8004AgentId) : null,
      hcs14Uaid: a.hcs14Uaid ?? null,
      netMargin: a.netMargin ?? null,
      genome: a.genome,
    }));
    return c.json({
      network,
      fleetDomain,
      agents: items,
    });
  });

  // Discovery endpoints (SPEC §3.3)
  app.get('/.well-known/agent-card.json', (c) => {
    const descriptors = deps.agents.map(toAgentDescriptor);
    return c.json(buildFleetAgentCard(descriptors, discoveryConfig));
  });

  app.get('/agents/:label/.well-known/agent-card.json', (c) => {
    const label = c.req.param('label');
    const found = findAgentByIdentifier(deps.agents, label);
    if (!found) {
      return c.json({ error: `Unknown agent: ${label}` }, 404);
    }
    return c.json(buildPerAgentCard(toAgentDescriptor(found), discoveryConfig));
  });

  app.get('/.well-known/ucp.json', (c) => {
    const descriptors = deps.agents.map(toAgentDescriptor);
    return c.json(buildUcpManifest(descriptors, discoveryConfig));
  });

  app.get('/ucp/manifest.json', (c) => {
    const descriptors = deps.agents.map(toAgentDescriptor);
    return c.json(buildUcpManifest(descriptors, discoveryConfig));
  });

  // Primary x402 Quote Endpoint (SPEC §3.1)
  app.get('/v1/quote', async (c) => {
    const queryResult = QuoteQuerySchema.safeParse({
      pool: c.req.query('pool'),
      side: c.req.query('side'),
      size: c.req.query('size'),
      agent: c.req.query('agent'),
      mode: c.req.query('mode'),
    });

    if (!queryResult.success) {
      return c.json(
        {
          error: 'Invalid quote query parameters',
          issues: queryResult.error.issues,
        },
        400,
      );
    }

    const { pool, side, size, agent: requestedAgent, mode } = queryResult.data;
    const selection = selectTargetAgent(deps.agents, requestedAgent);

    if (selection.pruned) {
      return c.json(
        {
          error: `Agent ${selection.pruned.ensName} has been pruned and can no longer issue quotes`,
          agent: selection.pruned.ensName,
          status: 'pruned',
        },
        410,
      );
    }

    if (selection.notFound || !selection.agent) {
      return c.json(
        {
          error: requestedAgent ? `Agent ${requestedAgent} not found` : 'No active agents available in fleet',
        },
        404,
      );
    }

    const targetAgent = selection.agent;
    const quotePriceUsdc = targetAgent.getQuotePriceUsdc();
    const resourceUrl = new URL(c.req.url, baseUrl).toString();
    const requirement = buildX402PaymentRequirement({
      network,
      asset: usdcAsset,
      quotePriceUsdc,
      payTo: targetAgent.hederaAccountId,
      resource: resourceUrl,
      facilitatorUrl,
      ...(deps.feePayer !== undefined ? { feePayer: deps.feePayer } : {}),
      agent: targetAgent.ensName,
    });

    const paymentSignature =
      c.req.header('payment-signature') ??
      c.req.header('PAYMENT-SIGNATURE') ??
      c.req.header('x-payment') ??
      c.req.header('X-PAYMENT');

    if (!paymentSignature || !paymentSignature.trim()) {
      const challenge = buildX402PaymentRequiredResponse([requirement]);
      c.header('PAYMENT-REQUIRED', challenge.headerValue);
      c.header('X-PAYMENT-REQUIRED', challenge.headerValue);
      return c.json(challenge.body, 402);
    }

    let settled;
    try {
      settled = await facilitator.verifyAndSettle(paymentSignature, requirement);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'x402 payment verification or settlement failed';
      const status = err instanceof X402SettlementError ? (err.statusCode as 402) : 402;
      const challenge = buildX402PaymentRequiredResponse([requirement], msg);
      c.header('PAYMENT-REQUIRED', challenge.headerValue);
      c.header('X-PAYMENT-REQUIRED', challenge.headerValue);
      return c.json(challenge.body, status);
    }

    // SPEC §0.1 Hard Rule 1: Strict traffic classification
    const trafficSource = classifyTrafficSource({
      payer: settled.payer,
      mode,
      builderControlledAddresses: builderAddresses,
    });

    const poolId = normalizePoolId(pool);
    const quoteResult = await targetAgent.priceQuote({
      poolId,
      side,
      size,
    });

    const nowMs = now();
    const pnlEntry: PnlLedgerEntry = {
      version: 1,
      agent: targetAgent.ensName,
      kind: 'revenue',
      category: 'quote',
      amount: settled.amountUsdc,
      asset: 'USDC',
      counterparty: settled.payer,
      txId: settled.txId,
      chain: `hedera-${network}`,
      ts: nowMs,
      trafficSource,
      ...(deps.epochId ? { epochId: deps.epochId } : {}),
    };

    await deps.hcs.publishPnlEntry(pnlEntry);

    const paymentResponseHeader = encodePaymentResponseHeader({
      success: true,
      txId: settled.txId,
      network: settled.network,
      payer: settled.payer,
      payTo: settled.payTo,
      amountAtomic: settled.amountAtomic,
    });

    c.header('PAYMENT-RESPONSE', paymentResponseHeader);
    c.header('X-PAYMENT-RESPONSE', paymentResponseHeader);

    return c.json(quoteResult.response, 200);
  });

  // Counterparty Reputation Feedback Endpoint (SPEC §4.2)
  app.post('/v1/feedback', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsedBody = FeedbackBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return c.json(
        {
          error: 'Invalid reputation feedback payload',
          issues: parsedBody.error.issues,
        },
        400,
      );
    }

    const foundAgent = findAgentByIdentifier(deps.agents, parsedBody.data.agent);
    const canonicalAgentName = foundAgent ? foundAgent.ensName : parsedBody.data.agent;

    const entry: ReputationEntry = ReputationEntrySchema.parse({
      version: 1,
      agent: canonicalAgentName,
      counterparty: parsedBody.data.counterparty,
      score: parsedBody.data.score,
      ...(parsedBody.data.comment !== undefined ? { comment: parsedBody.data.comment } : {}),
      ...(parsedBody.data.quoteTxId !== undefined ? { quoteTxId: parsedBody.data.quoteTxId } : {}),
      ...(parsedBody.data.reasoningHash !== undefined ? { reasoningHash: parsedBody.data.reasoningHash } : {}),
      ts: now(),
    });

    const hcsRes = await deps.hcs.publishReputationEntry(entry);

    let erc8004TxHash: Hex | undefined;
    if (deps.erc8004Reputation && foundAgent?.erc8004AgentId !== undefined) {
      const scaledValue = BigInt(Math.round(entry.score * 100));
      const feedbackHash = hashCanonical(entry);
      const res = await deps.erc8004Reputation.giveFeedback(
        BigInt(foundAgent.erc8004AgentId),
        scaledValue,
        2,
        'risk_quote',
        'x402',
        `${baseUrl}/v1/quote`,
        `hcs://REPUTATION/${hcsRes.txId}`,
        feedbackHash,
      );
      erc8004TxHash = res.hash;
    }

    return c.json({
      ok: true,
      hcsTxId: hcsRes.txId,
      ...(hcsRes.sequenceNumber ? { sequenceNumber: hcsRes.sequenceNumber } : {}),
      ...(erc8004TxHash ? { erc8004TxHash } : {}),
    });
  });

  // Human Guardrail Approval Endpoints (SPEC §4.4)
  app.get('/v1/guardrails/pending', (c) => {
    const pending: Array<PendingGuardrailAction & { approvalMessage: string }> = [];
    for (const agent of deps.agents) {
      if (!agent.guardrails) continue;
      for (const action of agent.guardrails.listPendingActions()) {
        pending.push({
          ...action,
          approvalMessage: agent.guardrails.getApprovalMessage(action.id),
        });
      }
    }
    return c.json({
      count: pending.length,
      pending,
    });
  });

  app.post('/v1/guardrails/:actionId/approve', async (c) => {
    const actionId = c.req.param('actionId');
    let rawBody: unknown = {};
    try {
      const text = await c.req.text();
      if (text.trim()) rawBody = JSON.parse(text);
    } catch {
      return c.json({ error: 'Invalid JSON body' }, 400);
    }

    const parsedBody = GuardrailApproveBodySchema.safeParse(rawBody);
    if (!parsedBody.success) {
      return c.json({ error: 'Invalid approval request payload', issues: parsedBody.error.issues }, 400);
    }

    // Locate the agent that owns this pending guardrail action
    let ownerAgent: GatewayAgentRuntimeAdapter | undefined;
    let pendingAction: PendingGuardrailAction | undefined;
    for (const agent of deps.agents) {
      const found = agent.guardrails?.getPendingAction(actionId);
      if (found) {
        ownerAgent = agent;
        pendingAction = found;
        break;
      }
    }

    if (!ownerAgent || !pendingAction || !ownerAgent.guardrails) {
      return c.json({ error: `Pending guardrail action not found: ${actionId}` }, 404);
    }

    if (pendingAction.status === 'approved') {
      return c.json({ error: `Guardrail action ${actionId} is already approved` }, 409);
    }

    const authHeader = c.req.header('authorization') ?? c.req.header('Authorization');
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
    const apiKeyHeader = c.req.header('x-admin-api-key') ?? c.req.header('X-ADMIN-API-KEY');
    const providedApiKey = bearerToken ?? apiKeyHeader ?? parsedBody.data.apiKey;
    const configuredAdminKey = deps.adminApiKey ?? process.env.ADMIN_API_KEY;
    const providedSignature = parsedBody.data.signature as Hex | undefined;

    const isAdminAuthenticated = Boolean(
      configuredAdminKey && configuredAdminKey.trim().length > 0 && providedApiKey === configuredAdminKey,
    );

    if (!isAdminAuthenticated && !providedSignature) {
      return c.json(
        {
          error:
            'Unauthorized: provide a valid ADMIN_API_KEY (Bearer / X-ADMIN-API-KEY) or an EIP-191 signature from HUMAN_APPROVAL_SIGNER_ADDRESS',
        },
        401,
      );
    }

    try {
      if (ownerAgent.approveAndExecuteGuardrail) {
        const customRes = await ownerAgent.approveAndExecuteGuardrail(actionId, {
          signature: providedSignature,
          approvedByAdminKey: isAdminAuthenticated,
        });
        return c.json({
          ok: true,
          actionId,
          agent: ownerAgent.ensName,
          status: customRes.evaluation.status,
          hcsTxId: customRes.evaluation.hcsTxId,
          ...(customRes.swapReceipt
            ? {
                swapReceipt: {
                  txId: customRes.swapReceipt.txId,
                  amountOut: customRes.swapReceipt.amountOut.toString(),
                  gasCostUsdc: customRes.swapReceipt.gasCostUsdc,
                  realizedPnlUsdc: customRes.swapReceipt.realizedPnlUsdc,
                },
              }
            : {}),
        });
      }

      let evalResult: GuardrailEvaluationResult;
      if (providedSignature) {
        evalResult = await ownerAgent.guardrails.approveAction(actionId, providedSignature);
      } else {
        // Authenticated via ADMIN_API_KEY: approve directly if signature not supplied, or require signature if GuardrailEngine enforces it.
        evalResult = await approveViaAdminKey(ownerAgent, pendingAction, deps.hcs, now);
      }

      if (!evalResult.canExecute || evalResult.status !== 'approved') {
        return c.json(
          {
            ok: false,
            actionId,
            agent: ownerAgent.ensName,
            status: evalResult.status,
            reason: evalResult.reason,
            hcsTxId: evalResult.hcsTxId,
          },
          422,
        );
      }

      let swapReceipt: SwapExecutionReceipt | undefined;
      const orderId = typeof pendingAction.payload.orderId === 'string' ? pendingAction.payload.orderId : undefined;
      if (ownerAgent.hedger && orderId) {
        swapReceipt = await ownerAgent.hedger.executeAfterApproval(orderId, evalResult);
      }

      return c.json({
        ok: true,
        actionId,
        agent: ownerAgent.ensName,
        status: evalResult.status,
        hcsTxId: evalResult.hcsTxId,
        ...(swapReceipt
          ? {
              swapReceipt: {
                txId: swapReceipt.txId,
                amountOut: swapReceipt.amountOut.toString(),
                gasCostUsdc: swapReceipt.gasCostUsdc,
                realizedPnlUsdc: swapReceipt.realizedPnlUsdc,
              },
            }
          : {}),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Guardrail approval failed';
      const isSigErr = message.toLowerCase().includes('signature') || message.toLowerCase().includes('signer');
      return c.json({ error: message }, isSigErr ? 401 : 400);
    }
  });

  return app;
}

async function approveViaAdminKey(
  agent: GatewayAgentRuntimeAdapter,
  item: PendingGuardrailAction,
  hcs: GatewayHcsPublisher,
  now: () => number,
): Promise<GuardrailEvaluationResult> {
  const nowMs = now();
  item.status = 'approved';
  item.approvedAt = nowMs;

  let hcsTxId = `admin-approval-${nowMs}`;
  if (hcs.publishDecisionEntry) {
    const res = await hcs.publishDecisionEntry({
      version: 1,
      agent: agent.ensName,
      inputsHash: item.inputsHash,
      model: item.model,
      promptHash: item.promptHash,
      output: {
        actionId: item.id,
        notionalUsdc: item.notionalUsdc,
        ...item.payload,
        approver: 'ADMIN_API_KEY',
      },
      action: item.action,
      guardrailStatus: 'approved',
      guardrailReason: 'Approved by ADMIN_API_KEY',
      ts: nowMs,
    });
    hcsTxId = res.txId;
  }

  return {
    actionId: item.id,
    status: 'approved',
    canExecute: true,
    hcsTxId,
    epochSpentUsdc: agent.guardrails?.getEpochSpentUsdc() ?? item.notionalUsdc,
  };
}
