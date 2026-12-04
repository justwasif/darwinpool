import { privateKeyToAccount } from 'viem/accounts';
import {
  hashCanonical,
  riskQuoteDomain,
  signRiskQuote,
  verifyRiskQuote,
  type AgentGenome,
  type PnlLedgerEntry,
  type QuoteResponse,
  type ReputationEntry,
  type RiskQuote,
} from '@darwinpool/shared';
import { type Address, type Hex, keccak256, stringToHex } from 'viem';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type GuardrailEvaluationResult,
  type PendingGuardrailAction,
  type PriceQuoteResult,
  type SwapExecutionReceipt,
} from '@darwinpool/runtime';
import { createGatewayApp, type GatewayAgentRuntimeAdapter, type GatewayDependencies, type GatewayHcsPublisher } from '../src/app.js';
import {
  buildX402PaymentRequirement,
  type FacilitatorVerificationAndSettlement,
  type X402FacilitatorClient,
  type X402V2Requirement,
} from '../src/facilitator.js';

const CHAIN_ID = 296;
const HOOK = '0x1111111111111111111111111111111111111112' as const;
const DOMAIN = riskQuoteDomain(CHAIN_ID, HOOK);

const GENOME: AgentGenome = {
  id: 'meanrev-02',
  name: 'meanrev-02.fleet.darwinpool.eth',
  generation: 1,
  parentId: 'meanrev-01',
  model: 'gemini-2.5-flash-lite',
  llmCallCadence: 2,
  quotePriceUsdc: 0.002,
  riskAppetite: 0.5,
  featureWeights: { volatility: 0.25, orderFlowImbalance: 0.25, newsSentiment: 0.25, liquidityDepth: 0.25 },
  hedgingPolicy: { toxicityTrigger: 0.5, maxHedgeFraction: 0.5, perTradeCapUsdc: 30, perEpochCapUsdc: 200, humanApprovalThresholdUsdc: 20 },
  spendingPolicy: { maxInferenceCostPerQuoteUsdc: 0.004, minMarginTarget: 0.25, priceAdjustmentStep: 0.0001 },
};

const POOL = '0x' + '11'.repeat(32);

const SIGNER = privateKeyToAccount('0x' + '22'.repeat(32));

async function makeSignedQuote(agentName: string, poolId: Hex): Promise<{ response: QuoteResponse; quote: RiskQuote; signature: Hex }> {
  const now = 1_700_000_000_000;
  const validUntil = Math.floor((now + 60_000) / 1000);
  const reasoningHash = keccak256(stringToHex(JSON.stringify({ agent: agentName, poolId, ts: now })));
  const quote: RiskQuote = {
    agentNode: keccak256(stringToHex(agentName)),
    poolId,
    toxicityBps: 1200n,
    expectedSlippageBps: 35n,
    volatility1hBps: 2400n,
    recommendedFeePips: 3200,
    validUntil: BigInt(validUntil),
    reasoningHash,
  };
  const signature = await signRiskQuote(quote, SIGNER, DOMAIN);
  const response = {
    agent: agentName,
    pool: poolId,
    toxicity: 0.12,
    expectedSlippageBps: 35,
    volatility1h: 0.024,
    liquidationRisk: { score: 0.1 },
    recommendedFeePips: 3200,
    validUntil,
    reasoningHash,
    signature,
  } as unknown as QuoteResponse;
  return { response, quote, signature };
}

interface StubFacilitatorOpts {
  payer: string;
  txId?: string;
  amountUsdc?: number;
}

function makeStubFacilitator(opts: StubFacilitatorOpts): X402FacilitatorClient {
  const txId = opts.txId ?? '0.0.123@1700000000.001';
  const amountUsdc = opts.amountUsdc ?? GENOME.quotePriceUsdc;
  const settled: FacilitatorVerificationAndSettlement = {
    payer: opts.payer,
    txId,
    network: 'hedera:testnet',
    amountUsdc,
    amountAtomic: String(Math.round(amountUsdc * 10 ** 6)),
    asset: '0.0.429274',
    payTo: '0.0.9001',
  };
  return {
    facilitatorUrl: 'https://api.testnet.blocky402.com',
    verify: async () => ({ isValid: true, payer: opts.payer }),
    settle: async () => ({ success: true, txId, network: 'hedera:testnet', payer: opts.payer }),
    verifyAndSettle: async () => settled,
  };
}

function makeHcs(): GatewayHcsPublisher & { pnl: PnlLedgerEntry[]; rep: ReputationEntry[]; decisions: unknown[] } {
  const pnl: PnlLedgerEntry[] = [];
  const rep: ReputationEntry[] = [];
  const decisions: unknown[] = [];
  return {
    pnl,
    rep,
    decisions,
    publishPnlEntry: async (entry) => {
      pnl.push(entry);
      return { txId: `pnl-${pnl.length}`, sequenceNumber: String(pnl.length) };
    },
    publishReputationEntry: async (entry) => {
      rep.push(entry);
      return { txId: `rep-${rep.length}`, sequenceNumber: String(rep.length) };
    },
    publishDecisionEntry: async (entry) => {
      decisions.push(entry);
      return { txId: `dec-${decisions.length}` };
    },
  };
}

function makeAgent(overrides: Partial<GatewayAgentRuntimeAdapter> = {}): GatewayAgentRuntimeAdapter {
  const signed = makeSignedQuote(GENOME.name, POOL);
  return {
    label: 'meanrev-02',
    ensName: GENOME.name,
    status: 'alive',
    genome: GENOME,
    hederaAccountId: '0.0.9001',
    evmSignerAddress: SIGNER.address,
    erc8004AgentId: '42',
    hcs14Uaid: 'hcs14:0.0.999',
    netMargin: 0.3,
    getQuotePriceUsdc: () => GENOME.quotePriceUsdc,
    priceQuote: async ({ poolId }) => {
      const s = await signed;
      return {
        response: s.response,
        quote: s.quote,
        decisionEntry: {} as never,
        decisionHcsTxId: 'dec-1',
        llmInvoked: false,
      } satisfies PriceQuoteResult;
    },
    ...overrides,
  } as GatewayAgentRuntimeAdapter;
}

function makeDeps(overrides: Partial<GatewayDependencies> = {}): { deps: GatewayDependencies; hcs: ReturnType<typeof makeHcs> } {
  const hcs = makeHcs();
  const deps: GatewayDependencies = {
    network: 'testnet',
    port: 3411,
    agents: [makeAgent()],
    hcs,
    builderControlledAddresses: [],
    now: () => 1_700_000_000_000,
    ...overrides,
  };
  return { deps, hcs };
}

describe('x402-gateway HTTP integration', () => {
  describe('GET /v1/quote — unpaid', () => {
    it('returns 402 Payment Required with x402 v2 Hedera payment requirements matching genome price', async () => {
      const { deps } = makeDeps();
      const app = createGatewayApp(deps);
      const res = await app.request('/v1/quote?pool=' + POOL + '&side=buy&size=10');
      expect(res.status).toBe(402);
      const body = (await res.json()) as { x402Version: number; error: string; accepts: X402V2Requirement[] };
      expect(body.x402Version).toBe(2);
      expect(body.accepts).toHaveLength(1);
      const req = body.accepts[0]!;
      expect(req.scheme).toBe('exact');
      expect(req.network).toBe('hedera:testnet');
      expect(req.asset).toBe('0.0.429274');
      expect(req.payTo).toBe('0.0.9001');
      const expectedAtomic = String(Math.round(GENOME.quotePriceUsdc * 10 ** 6));
      expect(req.maxAmountRequired).toBe(expectedAtomic);
      expect(req.extra.priceUsdc).toBe(GENOME.quotePriceUsdc);
      expect(req.extra.facilitatorUrl).toBeDefined();
      expect(res.headers.get('x-payment-required')).toBeDefined();
    });
  });

  describe('GET /v1/quote — paid', () => {
    it('verifies & settles via facilitator, returns signed EIP-712 QuoteResponse verifiable by verifyRiskQuote, and logs HCS PNL_LEDGER revenue', async () => {
      const externalPayer = '0.0.7777';
      const facilitator = makeStubFacilitator({ payer: externalPayer });
      const { deps, hcs } = makeDeps({ facilitator });
      const app = createGatewayApp(deps);

      const unpaid = await app.request('/v1/quote?pool=' + POOL + '&side=buy&size=10');
      const unpaidBody = (await unpaid.json()) as { accepts: X402V2Requirement[] };
      const requirement = unpaidBody.accepts[0]!;

      const paymentHeader = JSON.stringify({ payer: externalPayer, signature: '0xsig' });
      const res = await app.request('/v1/quote?pool=' + POOL + '&side=buy&size=10', {
        headers: { 'payment-signature': paymentHeader },
      });
      expect(res.status).toBe(200);
      const quoteBody = (await res.json()) as QuoteResponse;
      expect(quoteBody.agent).toBe(GENOME.name);
      expect(quoteBody.recommendedFeePips).toBeGreaterThanOrEqual(500);

      // The signed RiskQuote must verify against the agent's EVM signer.
      const ok = await verifyRiskQuote(
        {
          agentNode: keccak256(stringToHex(GENOME.name)),
          poolId: POOL as Hex,
          toxicityBps: 1200n,
          expectedSlippageBps: 35n,
          volatility1hBps: 2400n,
          recommendedFeePips: 3200,
          validUntil: BigInt(quoteBody.validUntil),
          reasoningHash: quoteBody.reasoningHash,
        },
        quoteBody.signature,
        SIGNER.address,
        DOMAIN,
      );
      expect(ok).toBe(true);

      expect(res.headers.get('payment-response')).toBeDefined();

      expect(hcs.pnl).toHaveLength(1);
      const entry = hcs.pnl[0]!;
      expect(entry.kind).toBe('revenue');
      expect(entry.category).toBe('quote');
      expect(entry.amount).toBe(GENOME.quotePriceUsdc);
      expect(entry.counterparty).toBe(externalPayer);
      expect(entry.trafficSource).toBe('external');
    });
  });

  describe('trafficSource classification', () => {
    it('tags builder-controlled payer OR ?mode=test as trafficSource=test', async () => {
      const builderAddr = '0.0.7777';
      const facilitator = makeStubFacilitator({ payer: builderAddr });
      const { deps, hcs } = makeDeps({
        facilitator,
        builderControlledAddresses: [builderAddr],
      });
      const app = createGatewayApp(deps);

      const paymentHeader = JSON.stringify({ payer: builderAddr });
      const res = await app.request('/v1/quote?pool=' + POOL + '&side=buy&size=10', {
        headers: { 'payment-signature': paymentHeader },
      });
      expect(res.status).toBe(200);
      expect(hcs.pnl[0]!.trafficSource).toBe('test');
    });

    it('tags ?mode=test as trafficSource=test even for independent payer', async () => {
      const externalPayer = '0.0.8888';
      const facilitator = makeStubFacilitator({ payer: externalPayer });
      const { deps, hcs } = makeDeps({ facilitator });
      const app = createGatewayApp(deps);

      const paymentHeader = JSON.stringify({ payer: externalPayer });
      const res = await app.request('/v1/quote?pool=' + POOL + '&side=buy&size=10&mode=test', {
        headers: { 'payment-signature': paymentHeader },
      });
      expect(res.status).toBe(200);
      expect(hcs.pnl[0]!.trafficSource).toBe('test');
    });

    it('tags independent non-builder payer as external', async () => {
      const externalPayer = '0.0.8888';
      const facilitator = makeStubFacilitator({ payer: externalPayer });
      const { deps, hcs } = makeDeps({ facilitator, builderControlledAddresses: ['0.0.7777'] });
      const app = createGatewayApp(deps);

      const paymentHeader = JSON.stringify({ payer: externalPayer });
      const res = await app.request('/v1/quote?pool=' + POOL + '&side=buy&size=10', {
        headers: { 'payment-signature': paymentHeader },
      });
      expect(res.status).toBe(200);
      expect(hcs.pnl[0]!.trafficSource).toBe('external');
    });
  });

  describe('pruned agent', () => {
    it('returns 410 Gone', async () => {
      const prunedAgent = makeAgent({ status: 'pruned', label: 'dead-01', ensName: 'dead-01.fleet.darwinpool.eth' });
      const { deps } = makeDeps({ agents: [prunedAgent] });
      const app = createGatewayApp(deps);
      const res = await app.request('/v1/quote?pool=' + POOL + '&side=buy&size=10&agent=dead-01');
      expect(res.status).toBe(410);
      const body = (await res.json()) as { status: string };
      expect(body.status).toBe('pruned');
    });
  });

  describe('POST /v1/feedback', () => {
    it('validates the payload and publishes a ReputationEntry to HCS REPUTATION', async () => {
      const { deps, hcs } = makeDeps();
      const app = createGatewayApp(deps);
      const res = await app.request('/v1/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          agent: 'meanrev-02',
          counterparty: '0.0.12345',
          score: 0.95,
          comment: 'good quote',
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; hcsTxId: string };
      expect(body.ok).toBe(true);
      expect(body.hcsTxId).toMatch(/^rep-/);
      expect(hcs.rep).toHaveLength(1);
      expect(hcs.rep[0]!.agent).toBe('meanrev-02.fleet.darwinpool.eth');
      expect(hcs.rep[0]!.score).toBe(0.95);
    });

    it('rejects invalid payload with 400', async () => {
      const { deps } = makeDeps();
      const app = createGatewayApp(deps);
      const res = await app.request('/v1/feedback', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ agent: '' }),
      });
      expect(res.status).toBe(400);
    });
  });

  describe('discovery endpoints', () => {
    it('returns a valid fleet A2A agent card at /.well-known/agent-card.json', async () => {
      const { deps } = makeDeps();
      const app = createGatewayApp(deps);
      const res = await app.request('/.well-known/agent-card.json');
      expect(res.status).toBe(200);
      const card = (await res.json()) as {
        protocolVersion: string;
        capabilities: { x402Payments: boolean };
        x402: { version: number; network: string; quoteEndpoint: string };
        fleet?: { agents: unknown[] };
      };
      expect(card.protocolVersion).toBe('0.2.5');
      expect(card.capabilities.x402Payments).toBe(true);
      expect(card.x402.version).toBe(2);
      expect(card.x402.network).toBe('hedera:testnet');
      expect(card.x402.quoteEndpoint).toContain('/v1/quote');
      expect(card.fleet?.agents.length).toBe(1);
    });

    it('returns a per-agent card at /agents/:label/.well-known/agent-card.json', async () => {
      const { deps } = makeDeps();
      const app = createGatewayApp(deps);
      const res = await app.request('/agents/meanrev-02/.well-known/agent-card.json');
      expect(res.status).toBe(200);
      const card = (await res.json()) as { identity?: { ensName: string; erc8004AgentId: string } };
      expect(card.identity?.ensName).toBe(GENOME.name);
      expect(card.identity?.erc8004AgentId).toBe('42');
    });

    it('returns 404 for unknown agent per-agent card', async () => {
      const { deps } = makeDeps();
      const app = createGatewayApp(deps);
      const res = await app.request('/agents/nope/.well-known/agent-card.json');
      expect(res.status).toBe(404);
    });

    it('returns a UCP manifest at /.well-known/ucp.json and /ucp/manifest.json', async () => {
      const { deps } = makeDeps();
      const app = createGatewayApp(deps);
      for (const path of ['/.well-known/ucp.json', '/ucp/manifest.json']) {
        const res = await app.request(path);
        expect(res.status).toBe(200);
        const manifest = (await res.json()) as {
          ucpVersion: string;
          catalog: Array<{ sku: string; price: { amountAtomic: string }; payment: { network: string } }>;
        };
        expect(manifest.ucpVersion).toBe('1.0');
        expect(manifest.catalog.length).toBe(1);
        expect(manifest.catalog[0]!.sku).toContain('meanrev-02');
        expect(manifest.catalog[0]!.price.amountAtomic).toBe(String(Math.round(GENOME.quotePriceUsdc * 10 ** 6)));
        expect(manifest.catalog[0]!.payment.network).toBe('hedera:testnet');
      }
    });
  });

  describe('guardrail approval', () => {
    function makeGuardrailAgent(actionId: string): {
      agent: GatewayAgentRuntimeAdapter;
      pendingAction: PendingGuardrailAction;
      executed: SwapExecutionReceipt[];
    } {
      const pendingAction: PendingGuardrailAction = {
        id: actionId,
        agent: GENOME.name,
        epochId: 'epoch-0',
        action: 'hedge_swap',
        notionalUsdc: 25,
        inputsHash: keccak256(stringToHex('inputs')) as Hex,
        model: 'guardrail-policy',
        promptHash: keccak256(stringToHex('prompt')) as Hex,
        payload: { orderId: 'order-1' },
        createdAt: 1_700_000_000_000,
        status: 'pending_approval',
      };
      const executed: SwapExecutionReceipt[] = [];
      const guardrails = {
        listPendingActions: () => [pendingAction],
        getPendingAction: (id: string) => (id === actionId ? pendingAction : undefined),
        getApprovalMessage: (id: string) => (id === actionId ? 'approve-' + id : ''),
        approveAction: async (id: string): Promise<GuardrailEvaluationResult> => {
          if (id !== actionId) throw new Error('unknown');
          pendingAction.status = 'approved';
          pendingAction.approvedAt = 1_700_000_000_001;
          return {
            actionId,
            status: 'approved',
            canExecute: true,
            hcsTxId: 'guard-approval-1',
            epochSpentUsdc: 25,
          };
        },
        getEpochSpentUsdc: () => 25,
        getEpochId: () => 'epoch-0',
      };
      const hedger = {
        executeAfterApproval: async (orderId: string): Promise<SwapExecutionReceipt> => {
          void orderId;
          const receipt = { txId: 'swap-tx-1', amountOut: 100n, gasCostUsdc: 0.01, realizedPnlUsdc: 0.5 };
          executed.push(receipt);
          return receipt;
        },
        getOrder: () => undefined,
        listOrders: () => [],
      };
      const agent = makeAgent({
        guardrails,
        hedger,
      } as unknown as Partial<GatewayAgentRuntimeAdapter>) as GatewayAgentRuntimeAdapter;
      return { agent, pendingAction, executed };
    }

    it('GET /v1/guardrails/pending lists pending hedge actions with approval messages', async () => {
      const { agent } = makeGuardrailAgent('act-1');
      const { deps } = makeDeps({ agents: [agent] });
      const app = createGatewayApp(deps);
      const res = await app.request('/v1/guardrails/pending');
      expect(res.status).toBe(200);
      const body = (await res.json()) as { count: number; pending: Array<{ id: string; approvalMessage: string }> };
      expect(body.count).toBe(1);
      expect(body.pending[0]!.id).toBe('act-1');
      expect(body.pending[0]!.approvalMessage).toContain('act-1');
    });

    it('rejects approval without admin key or signature with 401', async () => {
      const { agent } = makeGuardrailAgent('act-2');
      const { deps } = makeDeps({ agents: [agent] });
      const app = createGatewayApp(deps);
      const res = await app.request('/v1/guardrails/act-2/approve', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      expect(res.status).toBe(401);
    });

    it('executes the pending hedge when authorized via ADMIN_API_KEY', async () => {
      const { agent, executed } = makeGuardrailAgent('act-3');
      const { deps } = makeDeps({ agents: [agent], adminApiKey: 'secret-key' });
      const app = createGatewayApp(deps);
      const res = await app.request('/v1/guardrails/act-3/approve', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-api-key': 'secret-key' },
        body: '{}',
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; status: string; swapReceipt?: { txId: string } };
      expect(body.ok).toBe(true);
      expect(body.status).toBe('approved');
      expect(body.swapReceipt?.txId).toBe('swap-tx-1');
      expect(executed).toHaveLength(1);
    });

    it('rejects wrong admin key with 401', async () => {
      const { agent } = makeGuardrailAgent('act-4');
      const { deps } = makeDeps({ agents: [agent], adminApiKey: 'secret-key' });
      const app = createGatewayApp(deps);
      const res = await app.request('/v1/guardrails/act-4/approve', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-api-key': 'wrong' },
        body: '{}',
      });
      expect(res.status).toBe(401);
    });

    it('returns 404 for an unknown action id', async () => {
      const { deps } = makeDeps({ adminApiKey: 'secret-key' });
      const app = createGatewayApp(deps);
      const res = await app.request('/v1/guardrails/nope/approve', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-admin-api-key': 'secret-key' },
        body: '{}',
      });
      expect(res.status).toBe(404);
    });
  });

  describe('operational endpoints', () => {
    it('GET /health returns gateway status', async () => {
      const { deps } = makeDeps();
      const app = createGatewayApp(deps);
      const res = await app.request('/health');
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; network: string; activeAgentCount: number };
      expect(body.ok).toBe(true);
      expect(body.network).toBe('testnet');
      expect(body.activeAgentCount).toBe(1);
    });

    it('GET /v1/agents lists the fleet', async () => {
      const { deps } = makeDeps();
      const app = createGatewayApp(deps);
      const res = await app.request('/v1/agents');
      expect(res.status).toBe(200);
      const body = (await res.json()) as { agents: Array<{ label: string; status: string }> };
      expect(body.agents.length).toBe(1);
      expect(body.agents[0]!.label).toBe('meanrev-02');
    });

    it('rejects malformed quote query with 400', async () => {
      const { deps } = makeDeps();
      const app = createGatewayApp(deps);
      const res = await app.request('/v1/quote?pool=&side=buy&size=10');
      expect(res.status).toBe(400);
    });
  });
});
