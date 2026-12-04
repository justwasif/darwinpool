import { z } from 'zod';
import { Bytes32Schema } from './quotes.js';
const text = z.string().min(1);
const ts = z.number().int().nonnegative().safe();
export const PnlLedgerEntrySchema = z.strictObject({
  version: z.literal(1), agent: text, kind: z.enum(['revenue', 'cost']),
  category: z.enum(['quote', 'hookRebate', 'hedgePnL', 'inference', 'data', 'gas']),
  amount: z.number().nonnegative(), asset: text, counterparty: text, txId: text, chain: text, ts,
  trafficSource: z.enum(['external', 'test']), epochId: text.optional(),
}).superRefine((entry, ctx) => {
  const valid = entry.kind === 'revenue' ? ['quote', 'hookRebate', 'hedgePnL'] : ['inference', 'data', 'gas', 'hedgePnL'];
  if (!valid.includes(entry.category)) ctx.addIssue({ code: 'custom', path: ['category'], message: 'Category does not match kind' });
});
export const DecisionLogEntrySchema = z.strictObject({
  version: z.literal(1), agent: text, inputsHash: Bytes32Schema, model: text, promptHash: Bytes32Schema,
  output: z.json(), action: text, guardrailStatus: z.enum(['allowed', 'blocked', 'pending_approval', 'approved']),
  guardrailReason: text.optional(), txId: text.optional(), ts,
});
export const ReputationEntrySchema = z.strictObject({
  version: z.literal(1), agent: text, counterparty: text, score: z.number().finite(), comment: z.string().optional(),
  quoteTxId: text.optional(), reasoningHash: Bytes32Schema.optional(), ts,
});
export const EvolutionEntrySchema = z.strictObject({
  version: z.literal(1), epochId: text, step: z.number().int().nonnegative(),
  action: z.enum(['epoch_start', 'scored', 'prune', 'speciate', 'cca_launched', 'cca_finalized', 'epoch_closed']),
  agent: text.optional(), parent: text.optional(), child: text.optional(), genomeDiff: z.record(z.string(), z.json()).optional(), txIds: z.array(text), ts,
});
export type PnlLedgerEntry = z.infer<typeof PnlLedgerEntrySchema>;
export type DecisionLogEntry = z.infer<typeof DecisionLogEntrySchema>;
export type ReputationEntry = z.infer<typeof ReputationEntrySchema>;
export type EvolutionEntry = z.infer<typeof EvolutionEntrySchema>;

export interface EpochBooksOptions {
  capitalAllocated: number;
  builderControlledAddresses: readonly string[];
  asset: string;
  agent?: string;
  epochId?: string;
}
export function computeEpochBooks(entries: readonly PnlLedgerEntry[], options: EpochBooksOptions) {
  z.number().positive().parse(options.capitalAllocated);
  const builders = new Set(options.builderControlledAddresses.map((a) => a.toLowerCase()));
  const books = { revenue: 0, inferenceCost: 0, dataCost: 0, gasCost: 0, hedgeLoss: 0, netPnl: 0, netMargin: 0, excludedTestRevenue: 0, excludedBuilderRevenue: 0 };
  for (const raw of entries) {
    const e = PnlLedgerEntrySchema.parse(raw);
    if ((options.agent && e.agent !== options.agent) || (options.epochId && e.epochId !== options.epochId)) continue;
    if (e.asset !== options.asset) throw new Error('Mixed assets require conversion before epoch scoring');
    if (e.trafficSource === 'test') { if (e.kind === 'revenue') books.excludedTestRevenue += e.amount; continue; }
    if (builders.has(e.counterparty.toLowerCase())) { if (e.kind === 'revenue') books.excludedBuilderRevenue += e.amount; continue; }
    if (e.kind === 'revenue') books.revenue += e.amount;
    else if (e.category === 'inference') books.inferenceCost += e.amount;
    else if (e.category === 'data') books.dataCost += e.amount;
    else if (e.category === 'gas') books.gasCost += e.amount;
    else books.hedgeLoss += e.amount;
  }
  books.netPnl = books.revenue - books.inferenceCost - books.dataCost - books.gasCost - books.hedgeLoss;
  books.netMargin = books.netPnl / options.capitalAllocated;
  if (Object.values(books).some((v) => !Number.isFinite(v))) throw new Error('Epoch accounting overflow');
  return books;
}
