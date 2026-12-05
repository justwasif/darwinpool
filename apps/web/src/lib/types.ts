export interface AgentGenome {
  baseFeeBps: number;
  volatilityScaleBps: number;
  toxicityThreshold: number;
  maxSpreadBps: number;
  quoteTtlSec: number;
  hedgeRatioBps: number;
  mutationSeed?: number;
  [key: string]: number | string | boolean | undefined;
}

export interface AgentPnlSummary {
  revenue: string | number;
  inferenceCost: string | number;
  dataCost: string | number;
  gasCost: string | number;
  hedgeLoss: string | number;
  netPnl: string | number;
  entryCount: number;
  excludedTestCount: number;
  excludedTestRevenue: string | number;
  excludedBuilderCount: number;
  excludedBuilderRevenue: string | number;
}

export interface FleetAgent {
  ensName: string;
  node: string;
  label: string;
  parentEnsName: string | null;
  generation: number;
  status: 'alive' | 'pruned' | string;
  signerAddress: string;
  hederaAccountId: string;
  erc8004Id: string;
  hcs14Uaid: string;
  genome: AgentGenome;
  pnl: AgentPnlSummary;
}

export interface FleetTreeNode {
  ensName: string;
  node: string;
  label: string;
  status: string;
  generation: number;
  children?: FleetTreeNode[];
}

export interface FleetResponse {
  agents: FleetAgent[];
  tree?: FleetTreeNode | FleetTreeNode[];
}

export interface PnlLedgerEntry {
  id?: string;
  seq?: number;
  sequenceNumber?: number;
  timestamp: string | number;
  agent: string;
  epochId?: number | string;
  kind?: string;
  category?: string;
  trafficClass?: 'external' | 'test' | 'builder' | string;
  mode?: string;
  revenue?: string | number;
  inferenceCost?: string | number;
  dataCost?: string | number;
  gasCost?: string | number;
  hedgeLoss?: string | number;
  netDelta?: string | number;
  amount?: string | number;
  txHash?: string;
  hcsTopicId?: string;
  hcsSequenceNumber?: number;
  hashscanUrl?: string;
  etherscanUrl?: string;
  note?: string;
}

export interface AgentDecisionEntry {
  id: string;
  timestamp: string | number;
  agent: string;
  poolId?: string;
  side?: string;
  size?: string | number;
  proposedFeeBps?: number;
  rationale?: string;
  guardrailStatus: 'passed' | 'clamped' | 'pending_approval' | 'approved' | 'rejected' | string;
  guardrailReason?: string;
  actionId?: string;
  txHash?: string;
  hcsSequenceNumber?: number;
  hashscanUrl?: string;
}

export interface CounterpartyReputation {
  counterparty: string;
  erc8004Id?: string;
  swapCount: number;
  toxicCount: number;
  benignCount: number;
  toxicityScore: number;
  avgRealizedMarkoutBps: number;
  lastUpdated: string | number;
}

export interface HookEventRecord {
  id?: string;
  eventType: 'QuoteApplied' | 'QuoteRejected' | 'RebateAccrued' | string;
  poolId: string;
  agentNode: string;
  agentName?: string;
  feeBps: number;
  rebateAmount?: string | number;
  reason?: string;
  quoteId?: string;
  txHash: string;
  blockNumber?: number;
  timestamp: string | number;
  etherscanUrl?: string;
}

export interface AgentDetailResponse {
  agent: FleetAgent;
  pnl: AgentPnlSummary;
  pnlEntries: PnlLedgerEntry[];
  decisions: AgentDecisionEntry[];
  reputation: CounterpartyReputation[];
  hookEvents: HookEventRecord[];
  links?: {
    hashscanAccount?: string;
    hashscanTopic?: string;
    etherscanSigner?: string;
    ensApp?: string;
  };
}

export interface EnsComplianceCheck {
  standard: string;
  title: string;
  passed: boolean;
  value: string;
  detail: string;
}

export interface EnsResolveResponse {
  ensName: string;
  node: string;
  resolvedAt: string;
  rpcSource: string;
  registryAddress: string;
  owner: string | null;
  resolver: string | null;
  signerAddress: string | null;
  eacActiveRole: boolean;
  records: Record<string, string>;
  checks: {
    ensip25: EnsComplianceCheck;
    ensip26: EnsComplianceCheck;
    ensip28: EnsComplianceCheck;
    ensip31: EnsComplianceCheck;
    eacActive: EnsComplianceCheck;
    darwinStatus: EnsComplianceCheck;
  };
  allPassed: boolean;
  error?: string;
}

export interface X402AcceptOption {
  scheme: string;
  network: string;
  maxAmountRequired: string;
  resource: string;
  description?: string;
  mimeType?: string;
  payTo: string;
  maxTimeoutSeconds?: number;
  asset: string;
  extra?: Record<string, unknown>;
}

export interface SignedQuotePayload {
  poolId: string;
  agentNode: string;
  agentEnsName?: string;
  feeBps: number;
  expiry: number;
  quoteId: string;
  nonce?: string;
  signature: string;
  hookData: string;
  signerAddress: string;
}

export interface QuoteBuyResponse {
  step: '402_inspection' | 'settled';
  mode: 'external' | 'test';
  trafficNotice?: string;
  statusCode: number;
  paymentRequirements?: {
    x402Version: number;
    accepts: X402AcceptOption[];
    error?: string;
  };
  quote?: SignedQuotePayload;
  paymentResponseHeader?: string | null;
  settlementTxHash?: string | null;
  hashscanTxUrl?: string | null;
  hcsSequenceNumber?: number | null;
  hashscanTopicUrl?: string | null;
  error?: string;
}

export interface HookSimulateResponse {
  scenario: 'fresh' | 'no_hook_data' | 'pruned';
  poolId: string;
  zeroForOne: boolean;
  amountSpecified: string;
  agentName: string;
  agentNode: string;
  hookAddress: string;
  hookData: string;
  expectedEvent: 'QuoteApplied' | 'QuoteRejected' | 'DefaultFallback';
  appliedFeeBps: number;
  defaultFeeBps: number;
  rebateAccruedWei: string;
  rejectionReason: string | null;
  calldata: string;
  rpcSimulated: boolean;
  rpcResult?: string;
  txHash?: string | null;
  etherscanUrl?: string | null;
  timestamp: string;
  error?: string;
}

export interface EvolutionEpoch {
  epochId: number;
  closedAt: string | number;
  totalAgents: number;
  survivorCount: number;
  prunedAgents: string[];
  spawnedAgents: Array<{
    ensName: string;
    parentEnsName: string;
    generation: number;
    genomeDiff?: Record<string, { from: number | string; to: number | string }>;
  }>;
  txHashes?: string[];
  hcsSequenceNumber?: number;
}

export interface EvolutionEventRecord {
  id?: string;
  epochId: number;
  type: 'prune' | 'spawn' | 'cca_launch' | 'epoch_closed' | string;
  agentEnsName: string;
  parentEnsName?: string;
  details?: string;
  genomeBefore?: AgentGenome;
  genomeAfter?: AgentGenome;
  genomeDiff?: Record<string, { from: number | string; to: number | string }>;
  txHash?: string;
  etherscanUrl?: string;
  hashscanUrl?: string;
  timestamp: string | number;
}

export interface CcaAuctionRecord {
  auctionId: string;
  agentEnsName: string;
  tokenSymbol?: string;
  tokenAddress?: string;
  ccaContractAddress: string;
  clearingPrice: string | number;
  currencyRaised: string | number;
  targetRaise?: string | number;
  graduated: boolean;
  finalized: boolean;
  v4PoolId: string | null;
  txHash?: string;
  etherscanUrl?: string;
  createdAt?: string | number;
}

export interface EvolutionResponse {
  epochs: EvolutionEpoch[];
  events: EvolutionEventRecord[];
  auctions: CcaAuctionRecord[];
}

export interface BacktestStepPoint {
  step: number;
  timestamp?: string | number;
  midPrice: number;
  volatilityBps?: number;
  fixedFeeBps: number;
  darwinFeeBps: number;
  fixedCumulativeLvrUsd: number;
  darwinCumulativeLvrUsd: number;
  fixedCumulativeNetPnlUsd: number;
  darwinCumulativeNetPnlUsd: number;
}

export interface BacktestSummaryData {
  generatedAt: string;
  datasetName?: string;
  totalSwaps: number;
  toxicOrderFlowPct?: number;
  fixedFee: {
    feeBps: number;
    totalFeeRevenueUsd: number;
    totalLvrLossUsd: number;
    netLpPnlUsd: number;
    sharpeRatio?: number;
    maxDrawdownUsd?: number;
  };
  darwinHook: {
    avgFeeBps: number;
    minFeeBps?: number;
    maxFeeBps?: number;
    totalFeeRevenueUsd: number;
    totalLvrLossUsd: number;
    totalAgentRebatesUsd?: number;
    netLpPnlUsd: number;
    sharpeRatio?: number;
    maxDrawdownUsd?: number;
  };
  lvrReductionPct: number;
  netLpImprovementUsd: number;
  series: BacktestStepPoint[];
}

export interface BacktestApiResponse {
  available: boolean;
  filePath: string;
  message?: string;
  data?: BacktestSummaryData;
}
