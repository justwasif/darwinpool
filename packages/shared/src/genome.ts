import { z } from 'zod';
import { hashCanonical } from './quotes.js';
const money = z.number().nonnegative();
const fraction = z.number().min(0).max(1);
export const AgentGenomeSchema = z.strictObject({
  id: z.string().min(1), name: z.string().min(1), generation: z.number().int().nonnegative(), parentId: z.string().min(1).nullable(),
  model: z.string().min(1), llmCallCadence: z.number().int().positive(), quotePriceUsdc: money, riskAppetite: fraction,
  featureWeights: z.strictObject({ volatility: fraction, orderFlowImbalance: fraction, newsSentiment: fraction, liquidityDepth: fraction }),
  hedgingPolicy: z.strictObject({ toxicityTrigger: fraction, maxHedgeFraction: fraction, perTradeCapUsdc: money, perEpochCapUsdc: money, humanApprovalThresholdUsdc: money }),
  spendingPolicy: z.strictObject({ maxInferenceCostPerQuoteUsdc: money, minMarginTarget: z.number(), priceAdjustmentStep: money }),
});
export type AgentGenome = z.infer<typeof AgentGenomeSchema>;
export function hashGenome(genome: AgentGenome) { return hashCanonical(AgentGenomeSchema.parse(genome)); }
