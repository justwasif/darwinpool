import {
  computeEpochBooks,
  DecisionLogEntrySchema,
  PnlLedgerEntrySchema,
  ReputationEntrySchema,
  type DecisionLogEntry,
  type EpochBooksOptions,
  type PnlLedgerEntry,
  type ReputationEntry,
} from '@darwinpool/shared';
import type { HcsLedgerClient } from '@darwinpool/hedera';

export interface EpochAgentScore {
  agent: string;
  epochId: string;
  revenue: number;
  inferenceCost: number;
  dataCost: number;
  gasCost: number;
  hedgeLoss: number;
  netPnl: number;
  netMargin: number;
  excludedTestRevenue: number;
  excludedBuilderRevenue: number;
  reputationScore: number;
  reputationCount: number;
  quoteAccuracy: number;
  quoteCount: number;
  compositeScore: number;
  consecutiveNegativeEpochs: number;
}

export interface EpochPolicy {
  pruneNegativeEpochs: number;
  maxFleetSize: number;
  speciationMarginThreshold: number;
}

export interface EpochDecision {
  prunedAgents: string[];
  speciatingAgent: string | null;
  livingAgentsAfter: string[];
  updatedConsecutiveNegativeEpochs: Record<string, number>;
}

export interface ScoreEpochInput {
  epochId: string;
  livingAgents: readonly string[];
  capitalAllocatedByAgent: Readonly<Record<string, number>> | number;
  builderControlledAddresses: readonly string[];
  asset?: string | undefined;
  priorConsecutiveNegativeEpochs?: Readonly<Record<string, number>> | undefined;
  pnlEntries: readonly PnlLedgerEntry[];
  reputationEntries?: readonly ReputationEntry[] | undefined;
  decisionEntries?: readonly DecisionLogEntry[] | undefined;
  epochStartTs?: number | undefined;
  epochEndTs?: number | undefined;
}

function inTimeWindow(ts: number, start?: number, end?: number): boolean {
  if (start !== undefined && ts < start) return false;
  if (end !== undefined && ts > end) return false;
  return true;
}

function extractSlippageNumbers(output: unknown): { expected?: number; realized?: number } {
  if (typeof output !== 'object' || output === null || Array.isArray(output)) return {};
  const obj = output as Record<string, unknown>;
  const expected =
    typeof obj.expectedSlippageBps === 'number'
      ? obj.expectedSlippageBps
      : typeof obj.predictedSlippageBps === 'number'
        ? obj.predictedSlippageBps
        : undefined;
  const realized =
    typeof obj.realizedSlippageBps === 'number'
      ? obj.realizedSlippageBps
      : typeof obj.realisedSlippageBps === 'number'
        ? obj.realisedSlippageBps
        : typeof obj.actualSlippageBps === 'number'
          ? obj.actualSlippageBps
          : undefined;
  return {
    ...(expected !== undefined && Number.isFinite(expected) ? { expected } : {}),
    ...(realized !== undefined && Number.isFinite(realized) ? { realized } : {}),
  };
}

export function computeQuoteAccuracy(decisions: readonly DecisionLogEntry[], agent: string): {
  quoteAccuracy: number;
  quoteCount: number;
} {
  let pairedCount = 0;
  let totalQuoteCount = 0;
  let accuracySum = 0;

  for (const raw of decisions) {
    const entry = DecisionLogEntrySchema.parse(raw);
    if (entry.agent !== agent) continue;
    const { expected, realized } = extractSlippageNumbers(entry.output);
    if (entry.action === 'price_quote' || expected !== undefined) {
      totalQuoteCount += 1;
    }
    if (expected !== undefined && realized !== undefined) {
      const denom = Math.max(10, Math.abs(expected));
      const acc = Math.max(0, Math.min(1, 1 - Math.abs(realized - expected) / denom));
      accuracySum += acc;
      pairedCount += 1;
    }
  }

  if (pairedCount > 0) {
    return {
      quoteAccuracy: Number((accuracySum / pairedCount).toFixed(6)),
      quoteCount: totalQuoteCount,
    };
  }
  return {
    quoteAccuracy: totalQuoteCount > 0 ? 1 : 0.5,
    quoteCount: totalQuoteCount,
  };
}

export function computeReputationScore(
  entries: readonly ReputationEntry[],
  agent: string,
  builderControlledAddresses: readonly string[],
): { reputationScore: number; reputationCount: number } {
  const builders = new Set(builderControlledAddresses.map((a) => a.toLowerCase()));
  let sum = 0;
  let count = 0;
  for (const raw of entries) {
    const entry = ReputationEntrySchema.parse(raw);
    if (entry.agent !== agent) continue;
    if (builders.has(entry.counterparty.toLowerCase())) continue;
    sum += entry.score;
    count += 1;
  }
  if (count === 0) return { reputationScore: 0, reputationCount: 0 };
  return {
    reputationScore: Number((sum / count).toFixed(6)),
    reputationCount: count,
  };
}

export function scoreEpochFromHcsEntries(input: ScoreEpochInput): EpochAgentScore[] {
  const asset = input.asset ?? 'USDC';
  const priorNeg = input.priorConsecutiveNegativeEpochs ?? {};
  const reputationEntries = (input.reputationEntries ?? []).filter((e) =>
    inTimeWindow(e.ts, input.epochStartTs, input.epochEndTs),
  );
  const decisionEntries = (input.decisionEntries ?? []).filter((e) =>
    inTimeWindow(e.ts, input.epochStartTs, input.epochEndTs),
  );
  const pnlFiltered = input.pnlEntries.filter((e) => {
    if (e.epochId !== undefined) return e.epochId === input.epochId;
    return inTimeWindow(e.ts, input.epochStartTs, input.epochEndTs);
  });

  const scores: EpochAgentScore[] = [];
  for (const agent of input.livingAgents) {
    const capitalAllocated =
      typeof input.capitalAllocatedByAgent === 'number'
        ? input.capitalAllocatedByAgent
        : (input.capitalAllocatedByAgent[agent] ?? 100);

    const booksOpts: EpochBooksOptions = {
      capitalAllocated,
      builderControlledAddresses: input.builderControlledAddresses,
      asset,
      agent,
    };
    const books = computeEpochBooks(pnlFiltered, booksOpts);
    const rep = computeReputationScore(reputationEntries, agent, input.builderControlledAddresses);
    const qa = computeQuoteAccuracy(decisionEntries, agent);

    const prevNeg = priorNeg[agent] ?? 0;
    const consecutiveNegativeEpochs = books.netMargin < 0 ? prevNeg + 1 : 0;

    // Normalize reputation (which may be in [-100,100] or [0,1] or [0,5]) gently into a small tie-breaker boost,
    // while netMargin dominates the composite score.
    const normalizedRep = rep.reputationCount > 0 ? Math.tanh(rep.reputationScore / 5) : 0;
    const compositeScore = Number(
      (books.netMargin + normalizedRep * 0.05 + (qa.quoteAccuracy - 0.5) * 0.05).toFixed(8),
    );

    scores.push({
      agent,
      epochId: input.epochId,
      revenue: books.revenue,
      inferenceCost: books.inferenceCost,
      dataCost: books.dataCost,
      gasCost: books.gasCost,
      hedgeLoss: books.hedgeLoss,
      netPnl: books.netPnl,
      netMargin: books.netMargin,
      excludedTestRevenue: books.excludedTestRevenue,
      excludedBuilderRevenue: books.excludedBuilderRevenue,
      reputationScore: rep.reputationScore,
      reputationCount: rep.reputationCount,
      quoteAccuracy: qa.quoteAccuracy,
      quoteCount: qa.quoteCount,
      compositeScore,
      consecutiveNegativeEpochs,
    });
  }

  return scores;
}

export async function readEpochHcsMessages(
  hcs: HcsLedgerClient,
  cursors?: { pnl?: number; reputation?: number; decisions?: number },
): Promise<{
  pnlEntries: PnlLedgerEntry[];
  reputationEntries: ReputationEntry[];
  decisionEntries: DecisionLogEntry[];
}> {
  const pnlTopic = hcs.topics.PNL_LEDGER;
  const repTopic = hcs.topics.REPUTATION;
  const decTopic = hcs.topics.DECISIONS;

  if (!pnlTopic) throw new Error('Missing HCS topic PNL_LEDGER for epoch scoring');

  const pnlEntries: PnlLedgerEntry[] = [];
  for await (const msg of hcs.readTopicMessages(pnlTopic, cursors?.pnl ?? 0)) {
    const parsed = PnlLedgerEntrySchema.safeParse(JSON.parse(msg.decodedMessage));
    if (parsed.success) pnlEntries.push(parsed.data);
  }

  const reputationEntries: ReputationEntry[] = [];
  if (repTopic) {
    for await (const msg of hcs.readTopicMessages(repTopic, cursors?.reputation ?? 0)) {
      const parsed = ReputationEntrySchema.safeParse(JSON.parse(msg.decodedMessage));
      if (parsed.success) reputationEntries.push(parsed.data);
    }
  }

  const decisionEntries: DecisionLogEntry[] = [];
  if (decTopic) {
    for await (const msg of hcs.readTopicMessages(decTopic, cursors?.decisions ?? 0)) {
      const parsed = DecisionLogEntrySchema.safeParse(JSON.parse(msg.decodedMessage));
      if (parsed.success) decisionEntries.push(parsed.data);
    }
  }

  return { pnlEntries, reputationEntries, decisionEntries };
}

export async function scoreEpochFromHcs(
  hcs: HcsLedgerClient,
  options: Omit<ScoreEpochInput, 'pnlEntries' | 'reputationEntries' | 'decisionEntries'> & {
    cursors?: { pnl?: number; reputation?: number; decisions?: number } | undefined;
  },
): Promise<EpochAgentScore[]> {
  const { pnlEntries, reputationEntries, decisionEntries } = await readEpochHcsMessages(hcs, options.cursors);
  return scoreEpochFromHcsEntries({
    ...options,
    pnlEntries,
    reputationEntries,
    decisionEntries,
  });
}

export function evaluateEpochDecisions(scores: readonly EpochAgentScore[], policy: EpochPolicy): EpochDecision {
  if (policy.pruneNegativeEpochs < 1) throw new Error('pruneNegativeEpochs must be >= 1');
  if (policy.maxFleetSize < 1) throw new Error('maxFleetSize must be >= 1');

  const updatedConsecutiveNegativeEpochs: Record<string, number> = {};
  for (const s of scores) {
    updatedConsecutiveNegativeEpochs[s.agent] = s.consecutiveNegativeEpochs;
  }

  // Sort scores deterministically: highest compositeScore first, then netMargin, then alphabetical agent name.
  const rankedDesc = [...scores].sort((a, b) => {
    if (b.compositeScore !== a.compositeScore) return b.compositeScore - a.compositeScore;
    if (b.netMargin !== a.netMargin) return b.netMargin - a.netMargin;
    return a.agent.localeCompare(b.agent);
  });

  const prunedSet = new Set<string>();

  // 1) Prune any agent with netMargin < 0 for >= pruneNegativeEpochs consecutive epochs.
  for (const s of rankedDesc) {
    if (s.netMargin < 0 && s.consecutiveNegativeEpochs >= policy.pruneNegativeEpochs) {
      prunedSet.add(s.agent);
    }
  }

  // 2) If living fleet size after negative-margin prunes still exceeds maxFleetSize,
  // prune lowest-scoring agents (keeping at least 1 living agent unless all failed negative-margin rule).
  const remainingAsc = rankedDesc.filter((s) => !prunedSet.has(s.agent)).reverse();
  let remainingCount = remainingAsc.length;
  for (const candidate of remainingAsc) {
    if (remainingCount <= policy.maxFleetSize || remainingCount <= 1) break;
    prunedSet.add(candidate.agent);
    remainingCount -= 1;
  }

  const prunedAgents = rankedDesc
    .filter((s) => prunedSet.has(s.agent))
    .map((s) => s.agent)
    .reverse();
  const survivorsDesc = rankedDesc.filter((s) => !prunedSet.has(s.agent));

  // 3) Speciate rule: top-scoring living agent with netMargin >= speciationMarginThreshold spawns 1 child
  // (respecting maxFleetSize after prunes).
  let speciatingAgent: string | null = null;
  const topSurvivor = survivorsDesc[0];
  if (
    topSurvivor &&
    topSurvivor.netMargin >= policy.speciationMarginThreshold &&
    survivorsDesc.length < policy.maxFleetSize
  ) {
    speciatingAgent = topSurvivor.agent;
  }

  return {
    prunedAgents,
    speciatingAgent,
    livingAgentsAfter: survivorsDesc.map((s) => s.agent),
    updatedConsecutiveNegativeEpochs,
  };
}
