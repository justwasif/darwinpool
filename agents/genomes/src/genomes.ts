import { AgentGenomeSchema, type AgentGenome } from '@darwinpool/shared';

export const MOMENTUM_01_GENOME: AgentGenome = AgentGenomeSchema.parse({
  id: 'momentum-01', name: 'momentum-01.fleet.darwinpool.eth', generation: 0, parentId: null,
  model: 'gemini-2.5-pro', llmCallCadence: 2, quotePriceUsdc: 0.002, riskAppetite: 0.8,
  featureWeights: { volatility: 0.15, orderFlowImbalance: 0.4, newsSentiment: 0.35, liquidityDepth: 0.1 },
  hedgingPolicy: { toxicityTrigger: 0.55, maxHedgeFraction: 0.6, perTradeCapUsdc: 50, perEpochCapUsdc: 400, humanApprovalThresholdUsdc: 30 },
  spendingPolicy: { maxInferenceCostPerQuoteUsdc: 0.0015, minMarginTarget: 0.25, priceAdjustmentStep: 0.0002 },
});

export const MEANREV_02_GENOME: AgentGenome = AgentGenomeSchema.parse({
  id: 'meanrev-02', name: 'meanrev-02.fleet.darwinpool.eth', generation: 0, parentId: null,
  model: 'gemini-2.5-flash-lite', llmCallCadence: 10, quotePriceUsdc: 0.001, riskAppetite: 0.3,
  featureWeights: { volatility: 0.5, orderFlowImbalance: 0.15, newsSentiment: 0.05, liquidityDepth: 0.3 },
  hedgingPolicy: { toxicityTrigger: 0.35, maxHedgeFraction: 0.8, perTradeCapUsdc: 40, perEpochCapUsdc: 300, humanApprovalThresholdUsdc: 25 },
  spendingPolicy: { maxInferenceCostPerQuoteUsdc: 0.0002, minMarginTarget: 0.4, priceAdjustmentStep: 0.0001 },
});

export const NAIVE_03_GENOME: AgentGenome = AgentGenomeSchema.parse({
  id: 'naive-03', name: 'naive-03.fleet.darwinpool.eth', generation: 0, parentId: null,
  model: 'gemini-2.5-pro', llmCallCadence: 1, quotePriceUsdc: 0.0015, riskAppetite: 0.5,
  featureWeights: { volatility: 0.25, orderFlowImbalance: 0.25, newsSentiment: 0.25, liquidityDepth: 0.25 },
  hedgingPolicy: { toxicityTrigger: 0.5, maxHedgeFraction: 0.5, perTradeCapUsdc: 30, perEpochCapUsdc: 200, humanApprovalThresholdUsdc: 20 },
  spendingPolicy: { maxInferenceCostPerQuoteUsdc: 0.004, minMarginTarget: 0.1, priceAdjustmentStep: 0.0001 },
});

export const STARTING_GENOMES: readonly AgentGenome[] = Object.freeze([MOMENTUM_01_GENOME, MEANREV_02_GENOME, NAIVE_03_GENOME]);

const copy = (g: AgentGenome): AgentGenome => AgentGenomeSchema.parse(JSON.parse(JSON.stringify(g)));

export function listStartingGenomes(): AgentGenome[] {
  return STARTING_GENOMES.map(copy);
}

export function getStartingGenome(idOrName: string): AgentGenome {
  const key = idOrName.trim().toLowerCase();
  const found = STARTING_GENOMES.find((g) => g.id === key || g.name === key);
  if (!found) throw new Error(`Unknown starting genome: ${idOrName}`);
  return copy(found);
}
