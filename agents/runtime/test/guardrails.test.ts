import { describe, expect, it } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';
import type { DecisionLogEntry } from '@darwinpool/shared';
import { GuardrailEngine } from '../src/guardrails.js';

const POLICY = {
  toxicityTrigger: 0.5,
  maxHedgeFraction: 0.5,
  perTradeCapUsdc: 30,
  perEpochCapUsdc: 100,
  humanApprovalThresholdUsdc: 20,
};

const APPROVER = privateKeyToAccount('0x' + '33'.repeat(32));

function makeHcs() {
  const decisions: DecisionLogEntry[] = [];
  return {
    decisions,
    publishDecisionEntry: async (entry: DecisionLogEntry) => {
      decisions.push(entry);
      return { txId: `tx-${decisions.length}` };
    },
  };
}

describe('GuardrailEngine', () => {
  it('allows an action inside the caps and counts it against the epoch budget', async () => {
    const hcs = makeHcs();
    const engine = new GuardrailEngine({
      agent: 'agent-1',
      policy: POLICY,
      hcs,
      humanApprovalSignerAddress: APPROVER.address,
      now: () => 1_700_000_000_000,
    });

    const res = await engine.evaluate({ action: 'hedge_swap_execute', notionalUsdc: 10, payload: {} });
    expect(res.status).toBe('allowed');
    expect(res.canExecute).toBe(true);
    expect(engine.getEpochSpentUsdc()).toBe(10);
    expect(hcs.decisions[0]!.guardrailStatus).toBe('allowed');
  });

  it('blocks an action above the per-trade cap and logs the block', async () => {
    const hcs = makeHcs();
    const engine = new GuardrailEngine({ agent: 'agent-1', policy: POLICY, hcs, humanApprovalSignerAddress: APPROVER.address });

    const res = await engine.evaluate({ action: 'hedge_swap_execute', notionalUsdc: 31, payload: {} });
    expect(res.status).toBe('blocked');
    expect(res.canExecute).toBe(false);
    expect(res.reason).toContain('perTradeCapUsdc');
    expect(engine.getEpochSpentUsdc()).toBe(0);
    expect(hcs.decisions[0]!.guardrailStatus).toBe('blocked');
  });

  it('blocks an action that would breach the per-epoch cap', async () => {
    const hcs = makeHcs();
    const engine = new GuardrailEngine({ agent: 'agent-1', policy: POLICY, hcs, humanApprovalSignerAddress: APPROVER.address });

    await engine.evaluate({ action: 'hedge_swap_execute', notionalUsdc: 19, payload: {} });
    const res = await engine.evaluate({ action: 'hedge_swap_execute', notionalUsdc: 19, payload: {} });
    expect(res.status).toBe('allowed');
    expect(engine.getEpochSpentUsdc()).toBe(38);

    await engine.evaluate({ action: 'hedge_swap_execute', notionalUsdc: 19, payload: {} });
    await engine.evaluate({ action: 'hedge_swap_execute', notionalUsdc: 19, payload: {} });
    expect(engine.getEpochSpentUsdc()).toBe(76);

    const res2 = await engine.evaluate({ action: 'hedge_swap_execute', notionalUsdc: 19, payload: {} });
    expect(res2.status).toBe('allowed');
    expect(engine.getEpochSpentUsdc()).toBe(95);

    const blocked = await engine.evaluate({ action: 'hedge_swap_execute', notionalUsdc: 10, payload: {} });
    expect(blocked.status).toBe('blocked');
    expect(blocked.reason).toContain('perEpochCapUsdc');
    expect(engine.getEpochSpentUsdc()).toBe(95);
  });

  it('queues an action above the human approval threshold and only executes after a valid EIP-191 signature', async () => {
    const hcs = makeHcs();
    const engine = new GuardrailEngine({
      agent: 'agent-1',
      policy: POLICY,
      hcs,
      humanApprovalSignerAddress: APPROVER.address,
      now: () => 1_700_000_000_000,
    });

    const pending = await engine.evaluate({ action: 'hedge_swap_execute', notionalUsdc: 25, payload: { orderId: 'o1' } });
    expect(pending.status).toBe('pending_approval');
    expect(pending.canExecute).toBe(false);
    expect(engine.listPendingActions()).toHaveLength(1);
    expect(hcs.decisions[0]!.guardrailStatus).toBe('pending_approval');
    expect(engine.getEpochSpentUsdc()).toBe(0);

    const message = engine.getApprovalMessage(pending.actionId);
    const badSignature = await privateKeyToAccount('0x' + '44'.repeat(32)).signMessage({ message });
    await expect(engine.approveAction(pending.actionId, badSignature)).rejects.toThrow('Invalid EIP-191');

    const signature = await APPROVER.signMessage({ message });
    const approved = await engine.approveAction(pending.actionId, signature);
    expect(approved.status).toBe('approved');
    expect(approved.canExecute).toBe(true);
    expect(engine.getEpochSpentUsdc()).toBe(25);
    expect(hcs.decisions.some((d) => d.guardrailStatus === 'approved')).toBe(true);
  });
});
