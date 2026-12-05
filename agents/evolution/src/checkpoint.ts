import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';

export const CheckpointStepRecordSchema = z.strictObject({
  txIds: z.array(z.string().min(1)),
  data: z.record(z.string(), z.unknown()),
  completedAt: z.number().int().nonnegative(),
});
export type CheckpointStepRecord = z.infer<typeof CheckpointStepRecordSchema>;

export const EpochCheckpointSchema = z.strictObject({
  epochId: z.string().min(1),
  status: z.enum(['running', 'completed']),
  completedSteps: z.record(z.string(), CheckpointStepRecordSchema),
  startedAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  completedAt: z.number().int().nonnegative().optional(),
});
export type EpochCheckpoint = z.infer<typeof EpochCheckpointSchema>;

export const CheckpointFileSchema = z.strictObject({
  version: z.literal(1),
  epochs: z.record(z.string(), EpochCheckpointSchema),
  consecutiveNegativeEpochs: z.record(z.string(), z.number().int().nonnegative()).optional(),
});
export type CheckpointFile = z.infer<typeof CheckpointFileSchema>;

export type CheckpointStepKind =
  | 'epoch_start'
  | 'score'
  | `prune:${string}:revoke_ens`
  | `prune:${string}:sync_mainnet`
  | `prune:${string}:sweep_treasury`
  | `prune:${string}:log_hcs`
  | `speciate:${string}:mutate`
  | `speciate:${string}:create_hedera`
  | `speciate:${string}:mint_ens`
  | `speciate:${string}:delegate_eac`
  | `speciate:${string}:register_erc8004`
  | `speciate:${string}:build_hcs14`
  | `speciate:${string}:write_ens_records`
  | `speciate:${string}:sync_mainnet`
  | `speciate:${string}:launch_cca`
  | `speciate:${string}:finalize_cca`
  | `speciate:${string}:log_hcs`
  | 'close_epoch'
  | string;

export class EpochCheckpointStore {
  readonly filePath: string;
  private readonly now: () => number;

  constructor(filePath: string, now: () => number = Date.now) {
    if (!filePath.trim()) throw new Error('Checkpoint filePath is required');
    this.filePath = filePath;
    this.now = now;
  }

  private readStore(): CheckpointFile {
    if (!existsSync(this.filePath)) {
      return { version: 1, epochs: {} };
    }
    const raw = JSON.parse(readFileSync(this.filePath, 'utf8'));
    // Support both single-epoch root shape { epochId, status, completedSteps } and multi-epoch store shape
    if (typeof raw === 'object' && raw !== null && 'epochId' in raw && 'completedSteps' in raw && !('epochs' in raw)) {
      const nowMs = this.now();
      const single = EpochCheckpointSchema.parse({
        startedAt: nowMs,
        updatedAt: nowMs,
        ...raw,
      });
      return { version: 1, epochs: { [single.epochId]: single } };
    }
    if (typeof raw === 'object' && raw !== null && 'epochs' in raw) {
      const { epochId: _e, status: _s, completedSteps: _c, ...rest } = raw as Record<string, unknown>;
      return CheckpointFileSchema.parse(rest);
    }
    return CheckpointFileSchema.parse(raw);
  }

  private writeStore(store: CheckpointFile, activeEpochId?: string): void {
    const validated = CheckpointFileSchema.parse(store);
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
    // Also expose top-level { epochId, status, completedSteps } fields for the active epoch alongside epochs map
    // so callers inspecting the JSON directly see the exact SPEC shape.
    const active = activeEpochId ? validated.epochs[activeEpochId] : Object.values(validated.epochs).at(-1);
    const serialized = active
      ? {
          epochId: active.epochId,
          status: active.status,
          completedSteps: active.completedSteps,
          version: validated.version,
          epochs: validated.epochs,
          ...(validated.consecutiveNegativeEpochs
            ? { consecutiveNegativeEpochs: validated.consecutiveNegativeEpochs }
            : {}),
        }
      : validated;
    writeFileSync(tmp, JSON.stringify(serialized, null, 2), 'utf8');
    renameSync(tmp, this.filePath);
  }

  getOrCreateEpoch(epochId: string): EpochCheckpoint {
    const store = this.readStore();
    const existing = store.epochs[epochId];
    if (existing) return existing;
    const nowMs = this.now();
    const created: EpochCheckpoint = {
      epochId,
      status: 'running',
      completedSteps: {},
      startedAt: nowMs,
      updatedAt: nowMs,
    };
    store.epochs[epochId] = created;
    this.writeStore(store, epochId);
    return created;
  }

  getEpoch(epochId: string): EpochCheckpoint | undefined {
    return this.readStore().epochs[epochId];
  }

  shouldSkip(epochId: string, step: CheckpointStepKind): boolean {
    const epoch = this.getEpoch(epochId);
    if (!epoch) return false;
    return step in epoch.completedSteps;
  }

  getStep<T extends Record<string, unknown> = Record<string, unknown>>(
    epochId: string,
    step: CheckpointStepKind,
  ): (Omit<CheckpointStepRecord, 'data'> & { data: T }) | undefined {
    const epoch = this.getEpoch(epochId);
    const rec = epoch?.completedSteps[step];
    if (!rec) return undefined;
    return rec as Omit<CheckpointStepRecord, 'data'> & { data: T };
  }

  recordStep(
    epochId: string,
    step: CheckpointStepKind,
    record: { txIds: string[]; data?: Record<string, unknown> },
  ): CheckpointStepRecord {
    const store = this.readStore();
    const nowMs = this.now();
    const epoch: EpochCheckpoint = store.epochs[epochId] ?? {
      epochId,
      status: 'running',
      completedSteps: {},
      startedAt: nowMs,
      updatedAt: nowMs,
    };
    const stepRecord: CheckpointStepRecord = CheckpointStepRecordSchema.parse({
      txIds: record.txIds,
      data: record.data ?? {},
      completedAt: nowMs,
    });
    epoch.completedSteps[step] = stepRecord;
    epoch.updatedAt = nowMs;
    store.epochs[epochId] = epoch;
    this.writeStore(store, epochId);
    return stepRecord;
  }

  markEpochCompleted(epochId: string): EpochCheckpoint {
    const store = this.readStore();
    const nowMs = this.now();
    const epoch = store.epochs[epochId];
    if (!epoch) throw new Error(`Cannot complete unknown epoch checkpoint: ${epochId}`);
    epoch.status = 'completed';
    epoch.updatedAt = nowMs;
    epoch.completedAt = nowMs;
    store.epochs[epochId] = epoch;
    this.writeStore(store, epochId);
    return epoch;
  }

  getConsecutiveNegativeEpochs(): Record<string, number> {
    return this.readStore().consecutiveNegativeEpochs ?? {};
  }

  setConsecutiveNegativeEpochs(counts: Record<string, number>): void {
    const store = this.readStore();
    store.consecutiveNegativeEpochs = { ...counts };
    this.writeStore(store);
  }
}
