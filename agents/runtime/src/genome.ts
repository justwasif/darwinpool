import { AgentGenomeSchema, hashGenome, type AgentGenome } from '@darwinpool/shared';

export { AgentGenomeSchema, hashGenome, type AgentGenome };

export interface GenomeRuntimeView {
  id: string;
  name: string;
  model: string;
  llmCallCadence: number;
  quotePriceUsdc: number;
  riskAppetite: number;
  perTradeCapUsdc: number;
  perEpochCapUsdc: number;
  humanApprovalThresholdUsdc: number;
  maxInferenceCostPerQuoteUsdc: number;
  maxHedgeFraction: number;
  toxicityTrigger: number;
}

export function runtimeView(genome: AgentGenome): GenomeRuntimeView {
  const parsed = AgentGenomeSchema.parse(genome);
  return {
    id: parsed.id,
    name: parsed.name,
    model: parsed.model,
    llmCallCadence: parsed.llmCallCadence,
    quotePriceUsdc: parsed.quotePriceUsdc,
    riskAppetite: parsed.riskAppetite,
    perTradeCapUsdc: parsed.hedgingPolicy.perTradeCapUsdc,
    perEpochCapUsdc: parsed.hedgingPolicy.perEpochCapUsdc,
    humanApprovalThresholdUsdc: parsed.hedgingPolicy.humanApprovalThresholdUsdc,
    maxInferenceCostPerQuoteUsdc: parsed.spendingPolicy.maxInferenceCostPerQuoteUsdc,
    maxHedgeFraction: parsed.hedgingPolicy.maxHedgeFraction,
    toxicityTrigger: parsed.hedgingPolicy.toxicityTrigger,
  };
}

export function parseGenome(raw: unknown): AgentGenome {
  return AgentGenomeSchema.parse(raw);
}
