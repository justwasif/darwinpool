import { hashCanonical, SAUCERSWAP_V2, type HederaNetwork } from '@darwinpool/shared';
import { parseAbi, type Address } from 'viem';
import type { GuardrailEngine, GuardrailEvaluationResult } from './guardrails.js';
import type { HcsRuntimeLogger } from './x402Buyer.js';

export const saucerSwapRouterAbi = parseAbi([
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)',
]);

export interface ExactInputSingleParams {
  tokenIn: Address;
  tokenOut: Address;
  fee: number;
  recipient: Address;
  deadline: bigint;
  amountIn: bigint;
  amountOutMinimum: bigint;
  sqrtPriceLimitX96: bigint;
}

export interface SwapExecutionReceipt {
  txId: string;
  amountOut: bigint;
  gasCostUsdc: number;
  realizedPnlUsdc: number;
}

export interface SaucerSwapRouterExecutor {
  exactInputSingle(routerAddress: Address, params: ExactInputSingleParams): Promise<SwapExecutionReceipt>;
}

export interface ConditionalOrderInput {
  id?: string | undefined;
  side: 'buy' | 'sell';
  tokenIn: Address;
  tokenOut: Address;
  fee: number;
  amountIn: bigint;
  amountOutMinimum: bigint;
  notionalUsdc: number;
  triggerPrice: number;
  triggerToxicity: number;
}

export interface ConditionalOrder extends ConditionalOrderInput {
  id: string;
  status: 'open' | 'pending_approval' | 'executed' | 'cancelled' | 'blocked';
  guardrailActionId?: string | undefined;
  txId?: string | undefined;
  createdAt: number;
  updatedAt: number;
}

export interface MarketTriggerState {
  markPrice: number;
  toxicity: number;
}

export interface TriggerEvaluationSummary {
  triggeredOrderIds: string[];
  executedOrderIds: string[];
  pendingApprovalOrderIds: string[];
  blockedOrderIds: string[];
}

export interface SaucerSwapV2HedgerOptions {
  agent: string;
  network?: HederaNetwork | undefined;
  routerAddress?: Address | undefined;
  recipient: Address;
  guardrails: GuardrailEngine;
  executor: SaucerSwapRouterExecutor;
  hcs: HcsRuntimeLogger;
  model?: string | undefined;
  epochId?: string | undefined;
  trafficSource?: 'external' | 'test' | undefined;
  now?: (() => number) | undefined;
}

export class SaucerSwapV2Hedger {
  readonly network: HederaNetwork;
  readonly routerId: string;
  readonly routerAddress: Address;
  private orderSeq = 0;
  private readonly orders = new Map<string, ConditionalOrder>();
  private readonly now: () => number;
  private readonly model: string;
  private readonly trafficSource: 'external' | 'test';

  constructor(private readonly options: SaucerSwapV2HedgerOptions) {
    this.network = options.network ?? 'testnet';
    const deployment = SAUCERSWAP_V2[this.network].router;
    this.routerId = deployment.id;
    this.routerAddress = (options.routerAddress ?? deployment.address) as Address;
    this.now = options.now ?? Date.now;
    this.model = options.model ?? 'saucerswap-v2-hedger';
    this.trafficSource = options.trafficSource ?? 'external';
  }

  listOrders(): ConditionalOrder[] {
    return [...this.orders.values()];
  }

  getOrder(orderId: string): ConditionalOrder | undefined {
    return this.orders.get(orderId);
  }

  async placeOrder(input: ConditionalOrderInput): Promise<{ order: ConditionalOrder; hcsTxId: string }> {
    this.orderSeq += 1;
    const nowMs = this.now();
    const id = input.id ?? `order-${this.orderSeq}`;
    if (this.orders.has(id)) throw new Error(`Duplicate order id: ${id}`);

    const order: ConditionalOrder = {
      ...input,
      id,
      status: 'open',
      createdAt: nowMs,
      updatedAt: nowMs,
    };
    this.orders.set(id, order);

    const hcsRes = await this.logOrderDecision('hedge_order_place', order, 'allowed');
    return { order: { ...order }, hcsTxId: hcsRes.txId };
  }

  async moveOrder(
    orderId: string,
    updates: Partial<Pick<ConditionalOrderInput, 'triggerPrice' | 'triggerToxicity' | 'amountIn' | 'amountOutMinimum' | 'notionalUsdc'>>,
  ): Promise<{ order: ConditionalOrder; hcsTxId: string }> {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`Unknown order id: ${orderId}`);
    if (order.status !== 'open' && order.status !== 'pending_approval') {
      throw new Error(`Cannot move order in status ${order.status}`);
    }

    if (updates.triggerPrice !== undefined) order.triggerPrice = updates.triggerPrice;
    if (updates.triggerToxicity !== undefined) order.triggerToxicity = updates.triggerToxicity;
    if (updates.amountIn !== undefined) order.amountIn = updates.amountIn;
    if (updates.amountOutMinimum !== undefined) order.amountOutMinimum = updates.amountOutMinimum;
    if (updates.notionalUsdc !== undefined) order.notionalUsdc = updates.notionalUsdc;
    order.status = 'open';
    order.updatedAt = this.now();

    const hcsRes = await this.logOrderDecision('hedge_order_move', order, 'allowed');
    return { order: { ...order }, hcsTxId: hcsRes.txId };
  }

  async cancelOrder(orderId: string, reason = 'manual_cancel'): Promise<{ order: ConditionalOrder; hcsTxId: string }> {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`Unknown order id: ${orderId}`);
    if (order.status === 'executed' || order.status === 'cancelled') {
      throw new Error(`Cannot cancel order in status ${order.status}`);
    }

    order.status = 'cancelled';
    order.updatedAt = this.now();
    const hcsRes = await this.logOrderDecision('hedge_order_cancel', order, 'allowed', reason);
    return { order: { ...order }, hcsTxId: hcsRes.txId };
  }

  async evaluateTriggers(market: MarketTriggerState): Promise<TriggerEvaluationSummary> {
    const summary: TriggerEvaluationSummary = {
      triggeredOrderIds: [],
      executedOrderIds: [],
      pendingApprovalOrderIds: [],
      blockedOrderIds: [],
    };

    for (const order of this.orders.values()) {
      if (order.status !== 'open') continue;
      const priceTriggered =
        order.side === 'sell' ? market.markPrice <= order.triggerPrice : market.markPrice >= order.triggerPrice;
      const toxicityTriggered = market.toxicity >= order.triggerToxicity;
      if (!priceTriggered && !toxicityTriggered) continue;

      summary.triggeredOrderIds.push(order.id);
      const evalRes = await this.options.guardrails.evaluate({
        id: `hedge-${order.id}`,
        action: 'hedge_swap_execute',
        notionalUsdc: order.notionalUsdc,
        model: this.model,
        payload: {
          orderId: order.id,
          routerId: this.routerId,
          routerAddress: this.routerAddress,
          side: order.side,
          markPrice: market.markPrice,
          toxicity: market.toxicity,
        },
      });
      order.guardrailActionId = evalRes.actionId;
      order.updatedAt = this.now();

      if (evalRes.status === 'blocked') {
        order.status = 'blocked';
        summary.blockedOrderIds.push(order.id);
        continue;
      }

      if (evalRes.status === 'pending_approval') {
        order.status = 'pending_approval';
        summary.pendingApprovalOrderIds.push(order.id);
        continue;
      }

      if (evalRes.canExecute) {
        await this.executeApprovedOrder(order, evalRes);
        summary.executedOrderIds.push(order.id);
      }
    }

    return summary;
  }

  async executeAfterApproval(orderId: string, approvalResult: GuardrailEvaluationResult): Promise<SwapExecutionReceipt> {
    const order = this.orders.get(orderId);
    if (!order) throw new Error(`Unknown order id: ${orderId}`);
    if (order.status !== 'pending_approval') {
      throw new Error(`Order ${orderId} is not pending approval (status: ${order.status})`);
    }
    if (!approvalResult.canExecute || approvalResult.status !== 'approved') {
      throw new Error(`Guardrail approval result for ${orderId} does not permit execution`);
    }
    return this.executeApprovedOrder(order, approvalResult);
  }

  private async executeApprovedOrder(
    order: ConditionalOrder,
    guardrailEval: GuardrailEvaluationResult,
  ): Promise<SwapExecutionReceipt> {
    const nowMs = this.now();
    const params: ExactInputSingleParams = {
      tokenIn: order.tokenIn,
      tokenOut: order.tokenOut,
      fee: order.fee,
      recipient: this.options.recipient,
      deadline: BigInt(Math.floor(nowMs / 1000) + 300),
      amountIn: order.amountIn,
      amountOutMinimum: order.amountOutMinimum,
      sqrtPriceLimitX96: 0n,
    };

    const receipt = await this.options.executor.exactInputSingle(this.routerAddress, params);
    order.status = 'executed';
    order.txId = receipt.txId;
    order.updatedAt = nowMs;

    await this.logOrderDecision(
      'hedge_swap_executed',
      order,
      guardrailEval.status === 'approved' ? 'approved' : 'allowed',
      undefined,
      receipt.txId,
    );

    const pnlAmount = Math.abs(receipt.realizedPnlUsdc);
    await this.options.hcs.publishPnlEntry({
      version: 1,
      agent: this.options.agent,
      kind: receipt.realizedPnlUsdc >= 0 ? 'revenue' : 'cost',
      category: 'hedgePnL',
      amount: Number(pnlAmount.toFixed(6)),
      asset: 'USDC',
      counterparty: this.routerId,
      txId: receipt.txId,
      chain: `hedera-${this.network}`,
      ts: nowMs,
      trafficSource: this.trafficSource,
      ...(this.options.epochId ? { epochId: this.options.epochId } : {}),
    });

    if (receipt.gasCostUsdc > 0) {
      await this.options.hcs.publishPnlEntry({
        version: 1,
        agent: this.options.agent,
        kind: 'cost',
        category: 'gas',
        amount: Number(receipt.gasCostUsdc.toFixed(6)),
        asset: 'USDC',
        counterparty: this.routerId,
        txId: `${receipt.txId}:gas`,
        chain: `hedera-${this.network}`,
        ts: nowMs,
        trafficSource: this.trafficSource,
        ...(this.options.epochId ? { epochId: this.options.epochId } : {}),
      });
    }

    return receipt;
  }

  private async logOrderDecision(
    action: string,
    order: ConditionalOrder,
    guardrailStatus: 'allowed' | 'blocked' | 'pending_approval' | 'approved',
    guardrailReason?: string,
    txId?: string,
  ) {
    const payload = {
      orderId: order.id,
      routerId: this.routerId,
      routerAddress: this.routerAddress,
      side: order.side,
      tokenIn: order.tokenIn,
      tokenOut: order.tokenOut,
      fee: order.fee,
      amountIn: order.amountIn.toString(),
      amountOutMinimum: order.amountOutMinimum.toString(),
      notionalUsdc: order.notionalUsdc,
      triggerPrice: order.triggerPrice,
      triggerToxicity: order.triggerToxicity,
      status: order.status,
    };
    const inputsHash = hashCanonical(payload);
    const promptHash = hashCanonical({ action, routerId: this.routerId, orderId: order.id });
    return this.options.hcs.publishDecisionEntry({
      version: 1,
      agent: this.options.agent,
      inputsHash,
      model: this.model,
      promptHash,
      output: payload,
      action,
      guardrailStatus,
      ...(guardrailReason ? { guardrailReason } : {}),
      ...(txId ? { txId } : {}),
      ts: this.now(),
    });
  }
}
