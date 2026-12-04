import { hashCanonical, type AgentGenome, type DecisionLogEntry } from '@darwinpool/shared';
import { verifyMessage, type Address, type Hex } from 'viem';
import type { HcsDecisionLogger } from './x402Buyer.js';

export interface GuardedActionRequest {
  id?: string | undefined;
  action: string;
  notionalUsdc: number;
  inputsHash?: Hex | undefined;
  model?: string | undefined;
  promptHash?: Hex | undefined;
  payload: Record<string, unknown>;
}

export interface PendingGuardrailAction {
  id: string;
  agent: string;
  epochId: string;
  action: string;
  notionalUsdc: number;
  inputsHash: Hex;
  model: string;
  promptHash: Hex;
  payload: Record<string, unknown>;
  createdAt: number;
  status: 'pending_approval' | 'approved';
  approverSignature?: Hex | undefined;
  approvedAt?: number | undefined;
}

export interface GuardrailEvaluationResult {
  actionId: string;
  status: 'allowed' | 'blocked' | 'pending_approval' | 'approved';
  canExecute: boolean;
  reason?: string | undefined;
  hcsTxId: string;
  epochSpentUsdc: number;
}

export function buildApprovalMessage(params: {
  actionId: string;
  agent: string;
  epochId: string;
  action: string;
  notionalUsdc: number;
  inputsHash: Hex;
}): string {
  return [
    'DarwinPool Human Approval v1',
    `actionId:${params.actionId}`,
    `agent:${params.agent}`,
    `epochId:${params.epochId}`,
    `action:${params.action}`,
    `notionalUsdc:${params.notionalUsdc.toFixed(6)}`,
    `inputsHash:${params.inputsHash.toLowerCase()}`,
  ].join('\n');
}

export interface GuardrailEngineOptions {
  agent: string;
  policy: AgentGenome['hedgingPolicy'];
  hcs: HcsDecisionLogger;
  humanApprovalSignerAddress?: Address | undefined;
  epochId?: string | undefined;
  model?: string | undefined;
  now?: (() => number) | undefined;
}

export class GuardrailEngine {
  private epochId: string;
  private epochSpentUsdc = 0;
  private counter = 0;
  private readonly pending = new Map<string, PendingGuardrailAction>();
  private readonly now: () => number;
  private readonly defaultModel: string;

  constructor(private readonly options: GuardrailEngineOptions) {
    this.epochId = options.epochId ?? 'epoch-0';
    this.now = options.now ?? Date.now;
    this.defaultModel = options.model ?? 'guardrail-policy';
  }

  getEpochSpentUsdc(): number {
    return this.epochSpentUsdc;
  }

  getEpochId(): string {
    return this.epochId;
  }

  resetEpoch(newEpochId: string): void {
    this.epochId = newEpochId;
    this.epochSpentUsdc = 0;
    this.pending.clear();
  }

  listPendingActions(): PendingGuardrailAction[] {
    return [...this.pending.values()].filter((p) => p.status === 'pending_approval');
  }

  getPendingAction(id: string): PendingGuardrailAction | undefined {
    return this.pending.get(id);
  }

  getApprovalMessage(id: string): string {
    const item = this.pending.get(id);
    if (!item) throw new Error(`Unknown guardrail action id: ${id}`);
    return buildApprovalMessage({
      actionId: item.id,
      agent: item.agent,
      epochId: item.epochId,
      action: item.action,
      notionalUsdc: item.notionalUsdc,
      inputsHash: item.inputsHash,
    });
  }

  async evaluate(req: GuardedActionRequest): Promise<GuardrailEvaluationResult> {
    this.counter += 1;
    const actionId = req.id ?? `${this.options.agent}-${this.epochId}-${this.counter}`;
    const nowMs = this.now();
    const inputsHash =
      req.inputsHash ??
      hashCanonical({
        actionId,
        action: req.action,
        notionalUsdc: req.notionalUsdc,
        payload: req.payload,
      });
    const promptHash = req.promptHash ?? hashCanonical({ policy: this.options.policy, action: req.action });
    const model = req.model ?? this.defaultModel;
    const { perTradeCapUsdc, perEpochCapUsdc, humanApprovalThresholdUsdc } = this.options.policy;

    if (!(req.notionalUsdc >= 0) || !Number.isFinite(req.notionalUsdc)) {
      throw new Error(`Invalid notionalUsdc: ${req.notionalUsdc}`);
    }

    if (req.notionalUsdc > perTradeCapUsdc) {
      const reason = `Notional ${req.notionalUsdc} USDC exceeds perTradeCapUsdc ${perTradeCapUsdc} USDC`;
      const hcsRes = await this.logDecision({
        actionId,
        action: req.action,
        inputsHash,
        model,
        promptHash,
        notionalUsdc: req.notionalUsdc,
        payload: req.payload,
        guardrailStatus: 'blocked',
        guardrailReason: reason,
        ts: nowMs,
      });
      return {
        actionId,
        status: 'blocked',
        canExecute: false,
        reason,
        hcsTxId: hcsRes.txId,
        epochSpentUsdc: this.epochSpentUsdc,
      };
    }

    if (this.epochSpentUsdc + req.notionalUsdc > perEpochCapUsdc) {
      const reason = `Epoch spend ${this.epochSpentUsdc + req.notionalUsdc} USDC would exceed perEpochCapUsdc ${perEpochCapUsdc} USDC`;
      const hcsRes = await this.logDecision({
        actionId,
        action: req.action,
        inputsHash,
        model,
        promptHash,
        notionalUsdc: req.notionalUsdc,
        payload: req.payload,
        guardrailStatus: 'blocked',
        guardrailReason: reason,
        ts: nowMs,
      });
      return {
        actionId,
        status: 'blocked',
        canExecute: false,
        reason,
        hcsTxId: hcsRes.txId,
        epochSpentUsdc: this.epochSpentUsdc,
      };
    }

    if (req.notionalUsdc > humanApprovalThresholdUsdc) {
      const reason = `Notional ${req.notionalUsdc} USDC exceeds humanApprovalThresholdUsdc ${humanApprovalThresholdUsdc} USDC`;
      const pendingItem: PendingGuardrailAction = {
        id: actionId,
        agent: this.options.agent,
        epochId: this.epochId,
        action: req.action,
        notionalUsdc: req.notionalUsdc,
        inputsHash,
        model,
        promptHash,
        payload: req.payload,
        createdAt: nowMs,
        status: 'pending_approval',
      };
      this.pending.set(actionId, pendingItem);
      const hcsRes = await this.logDecision({
        actionId,
        action: req.action,
        inputsHash,
        model,
        promptHash,
        notionalUsdc: req.notionalUsdc,
        payload: req.payload,
        guardrailStatus: 'pending_approval',
        guardrailReason: reason,
        ts: nowMs,
      });
      return {
        actionId,
        status: 'pending_approval',
        canExecute: false,
        reason,
        hcsTxId: hcsRes.txId,
        epochSpentUsdc: this.epochSpentUsdc,
      };
    }

    this.epochSpentUsdc = Number((this.epochSpentUsdc + req.notionalUsdc).toFixed(6));
    const hcsRes = await this.logDecision({
      actionId,
      action: req.action,
      inputsHash,
      model,
      promptHash,
      notionalUsdc: req.notionalUsdc,
      payload: req.payload,
      guardrailStatus: 'allowed',
      ts: nowMs,
    });
    return {
      actionId,
      status: 'allowed',
      canExecute: true,
      hcsTxId: hcsRes.txId,
      epochSpentUsdc: this.epochSpentUsdc,
    };
  }

  async approveAction(actionId: string, approverSignature: Hex): Promise<GuardrailEvaluationResult> {
    const item = this.pending.get(actionId);
    if (!item) throw new Error(`Unknown pending guardrail action: ${actionId}`);
    if (item.status === 'approved') {
      throw new Error(`Guardrail action ${actionId} is already approved`);
    }
    const signerAddress = (this.options.humanApprovalSignerAddress ??
      process.env.HUMAN_APPROVAL_SIGNER_ADDRESS) as Address | undefined;
    if (!signerAddress || !/^0x[\da-f]{40}$/i.test(signerAddress)) {
      throw new Error('HUMAN_APPROVAL_SIGNER_ADDRESS is not configured');
    }

    const message = this.getApprovalMessage(actionId);
    const valid = await verifyMessage({
      address: signerAddress,
      message,
      signature: approverSignature,
    });
    if (!valid) {
      throw new Error('Invalid EIP-191 human approval signature');
    }

    if (this.epochSpentUsdc + item.notionalUsdc > this.options.policy.perEpochCapUsdc) {
      const reason = `Epoch spend ${this.epochSpentUsdc + item.notionalUsdc} USDC would exceed perEpochCapUsdc ${this.options.policy.perEpochCapUsdc} USDC at approval time`;
      const hcsRes = await this.logDecision({
        actionId: item.id,
        action: item.action,
        inputsHash: item.inputsHash,
        model: item.model,
        promptHash: item.promptHash,
        notionalUsdc: item.notionalUsdc,
        payload: item.payload,
        guardrailStatus: 'blocked',
        guardrailReason: reason,
        ts: this.now(),
      });
      return {
        actionId: item.id,
        status: 'blocked',
        canExecute: false,
        reason,
        hcsTxId: hcsRes.txId,
        epochSpentUsdc: this.epochSpentUsdc,
      };
    }

    const nowMs = this.now();
    item.status = 'approved';
    item.approverSignature = approverSignature;
    item.approvedAt = nowMs;
    this.epochSpentUsdc = Number((this.epochSpentUsdc + item.notionalUsdc).toFixed(6));

    const hcsRes = await this.logDecision({
      actionId: item.id,
      action: item.action,
      inputsHash: item.inputsHash,
      model: item.model,
      promptHash: item.promptHash,
      notionalUsdc: item.notionalUsdc,
      payload: { ...item.payload, approver: signerAddress },
      guardrailStatus: 'approved',
      guardrailReason: `Approved by ${signerAddress}`,
      ts: nowMs,
    });

    return {
      actionId: item.id,
      status: 'approved',
      canExecute: true,
      hcsTxId: hcsRes.txId,
      epochSpentUsdc: this.epochSpentUsdc,
    };
  }

  private async logDecision(params: {
    actionId: string;
    action: string;
    inputsHash: Hex;
    model: string;
    promptHash: Hex;
    notionalUsdc: number;
    payload: Record<string, unknown>;
    guardrailStatus: DecisionLogEntry['guardrailStatus'];
    guardrailReason?: string | undefined;
    ts: number;
  }) {
    return this.options.hcs.publishDecisionEntry({
      version: 1,
      agent: this.options.agent,
      inputsHash: params.inputsHash,
      model: params.model,
      promptHash: params.promptHash,
      output: {
        actionId: params.actionId,
        notionalUsdc: params.notionalUsdc,
        epochSpentUsdc: this.epochSpentUsdc,
        ...params.payload,
      },
      action: params.action,
      guardrailStatus: params.guardrailStatus,
      ...(params.guardrailReason ? { guardrailReason: params.guardrailReason } : {}),
      ts: params.ts,
    });
  }
}
