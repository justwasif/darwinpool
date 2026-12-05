import { AgentGenomeSchema, type AgentGenome } from '@darwinpool/shared';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';

export const MODEL_POOL = [
  'gemini-2.5-pro',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
] as const;

export interface MutationOptions {
  childLabel: string;
  childEnsName: string;
  generation: number;
  mutationRate: number;
  swapProb?: number | undefined;
  cadenceMutationProb?: number | undefined;
  rng?: (() => number) | undefined;
}

export interface GenomeDiff {
  field: string;
  old: unknown;
  new: unknown;
}

function defaultRng(): number {
  return randomBytes(4).readUInt32LE(0) / 0x1_0000_0000;
}

export function makeSeededRng(seed: number): () => number {
  // Linear congruential generator for deterministic tests.
  // Constants from Numerical Recipes (the "classic" LCG).
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

export function boxMuller(rng: () => number): number {
  const u1 = Math.max(Number.MIN_VALUE, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function mutateScalar(value: number, rate: number, bounds: { min: number; max: number }, rng: () => number): number {
  const spread = (bounds.max - bounds.min) * rate;
  const delta = boxMuller(rng) * spread;
  return clamp(value + delta, bounds.min, bounds.max);
}

function roundMoney(value: number): number {
  return Number(value.toFixed(6));
}

export function mutateGenome(parentGenome: AgentGenome, options: MutationOptions): { child: AgentGenome; diff: GenomeDiff[] } {
  const parsed = AgentGenomeSchema.parse(parentGenome);
  const rng = options.rng ?? defaultRng;
  const rate = options.mutationRate;
  const swapProb = options.swapProb ?? 0.05;
  const cadenceProb = options.cadenceMutationProb ?? 0.1;

  const diff: GenomeDiff[] = [];
  const pushDiff = (field: string, oldValue: unknown, newValue: unknown) => {
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) {
      diff.push({ field, old: oldValue, new: newValue });
    }
  };

  const newFeatureWeights = { ...parsed.featureWeights };
  const featureKeys = Object.keys(newFeatureWeights) as Array<keyof AgentGenome['featureWeights']>;
  for (const key of featureKeys) {
    newFeatureWeights[key] = clamp(newFeatureWeights[key] + boxMuller(rng) * rate, 0, 1);
  }
  const featureSum = featureKeys.reduce((sum, key) => sum + newFeatureWeights[key], 0);
  if (featureSum > 0) {
    for (const key of featureKeys) {
      newFeatureWeights[key] = newFeatureWeights[key] / featureSum;
    }
  }
  // After renormalization, clamp any residual tiny drift again.
  for (const key of featureKeys) {
    newFeatureWeights[key] = clamp(newFeatureWeights[key], 0, 1);
  }
  const featureTotal = featureKeys.reduce((sum, key) => sum + newFeatureWeights[key], 0);
  if (Math.abs(featureTotal - 1) > 1e-6) {
    // Force-sum to 1 to avoid schema floating-point surprises.
    newFeatureWeights[featureKeys[featureKeys.length - 1]!] += 1 - featureTotal;
    newFeatureWeights[featureKeys[featureKeys.length - 1]!] = clamp(newFeatureWeights[featureKeys[featureKeys.length - 1]!], 0, 1);
  }

  let newModel = parsed.model;
  if (rng() < swapProb) {
    const pool = MODEL_POOL.filter((m) => m !== parsed.model);
    newModel = pool[Math.floor(rng() * pool.length)] ?? parsed.model;
  }

  let newCadence = parsed.llmCallCadence;
  if (rng() < cadenceProb) {
    const delta = Math.round(boxMuller(rng) * Math.max(1, parsed.llmCallCadence * rate));
    newCadence = Math.max(1, parsed.llmCallCadence + delta);
  }

  const newQuotePrice = roundMoney(mutateScalar(parsed.quotePriceUsdc, rate, { min: 0, max: 10 }, rng));
  const newRiskAppetite = mutateScalar(parsed.riskAppetite, rate, { min: 0, max: 1 }, rng);

  const newHedgingPolicy = { ...parsed.hedgingPolicy };
  newHedgingPolicy.toxicityTrigger = mutateScalar(parsed.hedgingPolicy.toxicityTrigger, rate, { min: 0, max: 1 }, rng);
  newHedgingPolicy.maxHedgeFraction = mutateScalar(parsed.hedgingPolicy.maxHedgeFraction, rate, { min: 0, max: 1 }, rng);
  newHedgingPolicy.perTradeCapUsdc = roundMoney(mutateScalar(parsed.hedgingPolicy.perTradeCapUsdc, rate, { min: 0, max: 1_000_000 }, rng));
  newHedgingPolicy.perEpochCapUsdc = roundMoney(mutateScalar(parsed.hedgingPolicy.perEpochCapUsdc, rate, { min: 0, max: 10_000_000 }, rng));
  newHedgingPolicy.humanApprovalThresholdUsdc = roundMoney(mutateScalar(parsed.hedgingPolicy.humanApprovalThresholdUsdc, rate, { min: 0, max: 1_000_000 }, rng));

  const newSpendingPolicy = { ...parsed.spendingPolicy };
  newSpendingPolicy.maxInferenceCostPerQuoteUsdc = roundMoney(mutateScalar(parsed.spendingPolicy.maxInferenceCostPerQuoteUsdc, rate, { min: 0, max: 10 }, rng));
  newSpendingPolicy.minMarginTarget = mutateScalar(parsed.spendingPolicy.minMarginTarget, rate, { min: -1, max: 1 }, rng);
  newSpendingPolicy.priceAdjustmentStep = roundMoney(mutateScalar(parsed.spendingPolicy.priceAdjustmentStep, rate, { min: 0, max: 1 }, rng));

  const child: AgentGenome = AgentGenomeSchema.parse({
    id: options.childLabel,
    name: options.childEnsName,
    generation: options.generation,
    parentId: parsed.id,
    model: newModel,
    llmCallCadence: newCadence,
    quotePriceUsdc: newQuotePrice,
    riskAppetite: newRiskAppetite,
    featureWeights: newFeatureWeights,
    hedgingPolicy: newHedgingPolicy,
    spendingPolicy: newSpendingPolicy,
  });

  pushDiff('model', parsed.model, child.model);
  pushDiff('llmCallCadence', parsed.llmCallCadence, child.llmCallCadence);
  pushDiff('quotePriceUsdc', parsed.quotePriceUsdc, child.quotePriceUsdc);
  pushDiff('riskAppetite', parsed.riskAppetite, child.riskAppetite);
  for (const key of featureKeys) {
    pushDiff(`featureWeights.${key}`, parsed.featureWeights[key], child.featureWeights[key]);
  }
  for (const key of Object.keys(parsed.hedgingPolicy) as Array<keyof AgentGenome['hedgingPolicy']>) {
    pushDiff(`hedgingPolicy.${key}`, parsed.hedgingPolicy[key], child.hedgingPolicy[key]);
  }
  for (const key of Object.keys(parsed.spendingPolicy) as Array<keyof AgentGenome['spendingPolicy']>) {
    pushDiff(`spendingPolicy.${key}`, parsed.spendingPolicy[key], child.spendingPolicy[key]);
  }

  return { child, diff };
}

export function genomeDiff(parent: AgentGenome, child: AgentGenome): GenomeDiff[] {
  const p = AgentGenomeSchema.parse(parent);
  const c = AgentGenomeSchema.parse(child);
  const diff: GenomeDiff[] = [];
  const push = (field: string, oldValue: unknown, newValue: unknown) => {
    if (JSON.stringify(oldValue) !== JSON.stringify(newValue)) diff.push({ field, old: oldValue, new: newValue });
  };
  push('model', p.model, c.model);
  push('llmCallCadence', p.llmCallCadence, c.llmCallCadence);
  push('quotePriceUsdc', p.quotePriceUsdc, c.quotePriceUsdc);
  push('riskAppetite', p.riskAppetite, c.riskAppetite);
  for (const key of Object.keys(p.featureWeights) as Array<keyof AgentGenome['featureWeights']>) {
    push(`featureWeights.${key}`, p.featureWeights[key], c.featureWeights[key]);
  }
  for (const key of Object.keys(p.hedgingPolicy) as Array<keyof AgentGenome['hedgingPolicy']>) {
    push(`hedgingPolicy.${key}`, p.hedgingPolicy[key], c.hedgingPolicy[key]);
  }
  for (const key of Object.keys(p.spendingPolicy) as Array<keyof AgentGenome['spendingPolicy']>) {
    push(`spendingPolicy.${key}`, p.spendingPolicy[key], c.spendingPolicy[key]);
  }
  return diff;
}

export function validateMutationOptions(opts: unknown): MutationOptions {
  return z.strictObject({
    childLabel: z.string().min(1),
    childEnsName: z.string().min(1),
    generation: z.number().int().nonnegative(),
    mutationRate: z.number().min(0).max(1),
    swapProb: z.number().min(0).max(1).optional(),
    cadenceMutationProb: z.number().min(0).max(1).optional(),
    rng: z.custom<() => number>((v) => typeof v === 'function').optional(),
  }).parse(opts);
}
