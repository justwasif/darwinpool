import { describe, expect, it } from 'vitest';
import type { Address, Hex } from 'viem';
import type { DecisionLogEntry, PnlLedgerEntry } from '@darwinpool/shared';
import { GuardrailEngine } from '../src/guardrails.js';
import { SaucerSwapV2Hedger, type ExactInputSingleParams, type SwapExecutionReceipt } from '../src/hedger.js';

const TOKEN_A = '0x000000000000000000000000000000000000000a' as Address;
const TOKEN_B = '0x000000000000000000000000000000000000000b' as Address;
const RECIPIENT = '0x00000000000000000000000000000000000000cc' as Address;

const POLICY = {
  toxicityTrigger: 0.5,
  maxHedgeFraction: 0.5,
  perTradeCapUsdc: 30,
  perEpochCapUsdc: 100,
  humanApprovalThresholdUsdc: 20,
};

function makeHcs() {
  const decisions: DecisionLogEntry[] = [];
  const pnl: PnlLedgerEntry[] = [];
  return {
    decisions,
    pnl,
    publishDecisionEntry: async (entry: DecisionLogEntry) => {
      decisions.push(entry);
      return { txId: `tx-${decisions.length}` };
    },
    publishPnlEntry: async (entry: PnlLedgerEntry) => {
      pnl.push(entry);
      return { txId: `pnl-${pnl.length}` };
    },
  };
}

function makeExecutor(log: ExactInputSingleParams[] = []) {
  return {
    exactInputSingle: async (_router: Address, params: ExactInputSingleParams): Promise<SwapExecutionReceipt> => {
      log.push(params);
      return { txId: 'swap-tx-1', amountOut: 990n, gasCostUsdc: 0.002, realizedPnlUsdc: 1.5 };
    },
  };
}

function makeHedger(overrides: { notionalUsdc?: number; executor?: ReturnType<typeof makeExecutor> } = {}) {
  const hcs = makeHcs();
  const guardrails = new GuardrailEngine({ agent: 'agent-1', policy: POLICY, hcs, now: () => 1_700_000_000_000 });
  const calls: ExactInputSingleParams[] = [];
  const executor = overrides.executor ?? makeExecutor(calls);
  const hedger = new SaucerSwapV2Hedger({
    agent: 'agent-1',
    network: 'testnet',
    recipient: RECIPIENT,
    guardrails,
    executor,
    hcs,
    now: () => 1_700_000_000_000,
  });
  const order = {
    side: 'sell' as const,
    tokenIn: TOKEN_A,
    tokenOut: TOKEN_B,
    fee: 500,
    amountIn: 1_000_000n,
    amountOutMinimum: 900_000n,
    notionalUsdc: overrides.notionalUsdc ?? 10,
    triggerPrice: 2900,
    triggerToxicity: 0.6,
  };
  return { hcs, guardrails, hedger, executor, calls, order };
}

describe('SaucerSwapV2Hedger', () => {
  it('places, moves and cancels conditional orders and logs each action to DECISIONS', async () => {
    const { hedger, hcs } = makeHedger();

    const placed = await hedger.placeOrder({
      side: 'sell',
      tokenIn: TOKEN_A,
      tokenOut: TOKEN_B,
      fee: 500,
      amountIn: 1_000_000n,
      amountOutMinimum: 900_000n,
      notionalUsdc: 10,
      triggerPrice: 2900,
      triggerToxicity: 0.6,
    });
    expect(placed.order.status).toBe('open');
    expect(hedger.listOrders()).toHaveLength(1);

    const moved = await hedger.moveOrder(placed.order.id, { triggerPrice: 2800 });
    expect(moved.order.triggerPrice).toBe(2800);

    const cancelled = await hedger.cancelOrder(placed.order.id, 'risk_reduced');
    expect(cancelled.order.status).toBe('cancelled');

    const actions = hcs.decisions.map((d) => d.action);
    expect(actions).toContain('hedge_order_place');
    expect(actions).toContain('hedge_order_move');
    expect(actions).toContain('hedge_order_cancel');
  });

  it('executes a triggered order through the SaucerSwap V2 router and logs hedge PnL and gas', async () => {
    const { hedger, hcs, calls } = makeHedger();
    await hedger.placeOrder({
      side: 'sell',
      tokenIn: TOKEN_A,
      tokenOut: TOKEN_B,
      fee: 500,
      amountIn: 1_000_000n,
      amountOutMinimum: 900_000n,
      notionalUsdc: 10,
      triggerPrice: 2900,
      triggerToxicity: 0.6,
    });

    const summary = await hedger.evaluateTriggers({ markPrice: 2850, toxicity: 0.2 });
    expect(summary.triggeredOrderIds).toHaveLength(1);
    expect(summary.executedOrderIds).toHaveLength(1);
    expect(summary.pendingApprovalOrderIds).toHaveLength(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.recipient).toBe(RECIPIENT);
    expect(calls[0]!.amountIn).toBe(1_000_000n);

    expect(hedger.getOrder('order-1')!.status).toBe('executed');
    expect(hedger.getOrder('order-1')!.txId).toBe('swap-tx-1');
    expect(hcs.decisions.some((d) => d.action === 'hedge_swap_executed')).toBe(true);
    expect(hcs.pnl.map((p) => p.category)).toEqual(expect.arrayContaining(['hedgePnL', 'gas']));
    expect(hcs.pnl.find((p) => p.category === 'hedgePnL')!.amount).toBeCloseTo(1.5, 6);
    expect(hcs.pnl.find((p) => p.category === 'gas')!.amount).toBeCloseTo(0.002, 6);
  });

  it('does not swap when the guardrail blocks the action', async () => {
    const { hedger, calls, hcs } = makeHedger({ notionalUsdc: 45 });
    await hedger.placeOrder({
      side: 'sell',
      tokenIn: TOKEN_A,
      tokenOut: TOKEN_B,
      fee: 500,
      amountIn: 1_000_000n,
      amountOutMinimum: 900_000n,
      notionalUsdc: 45,
      triggerPrice: 2900,
      triggerToxicity: 0.6,
    });

    const summary = await hedger.evaluateTriggers({ markPrice: 2850, toxicity: 0.2 });
    expect(summary.blockedOrderIds).toHaveLength(1);
    expect(summary.executedOrderIds).toHaveLength(0);
    expect(calls).toHaveLength(0);
    expect(hedger.getOrder('order-1')!.status).toBe('blocked');
    expect(hcs.decisions.some((d) => d.guardrailStatus === 'blocked')).toBe(true);
  });

  it('holds a triggered order above the human approval threshold until it is approved', async () => {
    const { hedger, calls } = makeHedger({ notionalUsdc: 25 });
    await hedger.placeOrder({
      side: 'sell',
      tokenIn: TOKEN_A,
      tokenOut: TOKEN_B,
      fee: 500,
      amountIn: 1_000_000n,
      amountOutMinimum: 900_000n,
      notionalUsdc: 25,
      triggerPrice: 2900,
      triggerToxicity: 0.6,
    });

    const summary = await hedger.evaluateTriggers({ markPrice: 2850, toxicity: 0.2 });
    expect(summary.pendingApprovalOrderIds).toHaveLength(1);
    expect(calls).toHaveLength(0);
    expect(hedger.getOrder('order-1')!.status).toBe('pending_approval');
  });
});
