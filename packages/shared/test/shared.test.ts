import { describe, it, expect } from 'vitest';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { encodeAbiParameters, keccak256, stringToHex, type Hex } from 'viem';
import { RiskQuoteSchema, RISK_QUOTE_TYPES, riskQuoteDomain, signRiskQuote, verifyRiskQuote, encodeQuoteHookData, decodeQuoteHookData, clampFeePips, DEFAULT_FEE_PIPS, AgentGenomeSchema, hashGenome, PnlLedgerEntrySchema, DecisionLogEntrySchema, ReputationEntrySchema, EvolutionEntrySchema, QuoteResponseSchema, computeEpochBooks, hashscanUrl, etherscanUrl, type PnlLedgerEntry } from '../src/index.js';
const hash = keccak256(stringToHex('fixture'));
const quote = { agentNode: hash, poolId: hash, toxicityBps: 2500n, expectedSlippageBps: 12n, volatility1hBps: 340n, recommendedFeePips: 4500, validUntil: 1733450000n, reasoningHash: hash };
const domain = riskQuoteDomain(11155111, '0x1111111111111111111111111111111111111111');
const genome = { id: 'a', name: 'agent', generation: 0, parentId: null, model: 'model', llmCallCadence: 1, quotePriceUsdc: 0.001, riskAppetite: 0.5, featureWeights: { volatility: 0.25, orderFlowImbalance: 0.25, newsSentiment: 0.25, liquidityDepth: 0.25 }, hedgingPolicy: { toxicityTrigger: 0.8, maxHedgeFraction: 0.5, perTradeCapUsdc: 1, perEpochCapUsdc: 10, humanApprovalThresholdUsdc: 5 }, spendingPolicy: { maxInferenceCostPerQuoteUsdc: 0.0001, minMarginTarget: 0.2, priceAdjustmentStep: 0.001 } };
const entry: PnlLedgerEntry = { version: 1, agent: 'a', kind: 'revenue', category: 'quote', amount: 10, asset: 'USDC', counterparty: 'buyer', txId: 'tx', chain: 'hedera', ts: 1, trafficSource: 'external', epochId: 'e' };
describe('Solidity quote compatibility', () => {
  it('signs and verifies with chain, contract, message and signer separation', async () => {
    const account = privateKeyToAccount(generatePrivateKey());
    const signature = await signRiskQuote(quote, account, domain);
    expect(await verifyRiskQuote(quote, signature, account.address, domain)).toBe(true);
    expect(await verifyRiskQuote({ ...quote, toxicityBps: 1n }, signature, account.address, domain)).toBe(false);
    expect(await verifyRiskQuote(quote, signature, account.address, { ...domain, chainId: 1 })).toBe(false);
    expect(await verifyRiskQuote(quote, signature, account.address, { ...domain, verifyingContract: '0x2222222222222222222222222222222222222222' })).toBe(false);
    expect(await verifyRiskQuote(quote, signature, privateKeyToAccount(generatePrivateKey()).address, domain)).toBe(false);
    const highS = `${signature.slice(0, 66)}${'f'.repeat(64)}${signature.slice(130)}` as Hex;
    expect(await verifyRiskQuote(quote, highS, account.address, domain)).toBe(false);
    expect(await verifyRiskQuote(quote, '0x', account.address, domain)).toBe(false);
  });
  it('encodes the Solidity static struct and dynamic bytes in exactly 416 bytes', async () => {
    const sig = await signRiskQuote(quote, privateKeyToAccount(generatePrivateKey()), domain);
    const encoded = encodeQuoteHookData(quote, sig);
    const words = [quote.agentNode, quote.poolId, quote.toxicityBps, quote.expectedSlippageBps, quote.volatility1hBps, quote.recommendedFeePips, quote.validUntil, quote.reasoningHash];
    const flat = encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'uint24' }, { type: 'uint64' }, { type: 'bytes32' }, { type: 'bytes' }], [...words, sig] as never);
    expect(encoded).toBe(flat);
    expect((encoded.length - 2) / 2).toBe(416);
    expect(BigInt(`0x${encoded.slice(514, 578)}`)).toBe(288n);
    expect(BigInt(`0x${encoded.slice(578, 642)}`)).toBe(65n);
    expect(decodeQuoteHookData(encoded)).toEqual({ quote, signature: sig });
    expect(() => decodeQuoteHookData(`${encoded.slice(0, -2)}01`)).toThrow('Noncanonical');
    expect(() => decodeQuoteHookData('0x')).toThrow('416');
    expect(() => encodeQuoteHookData(quote, '0x')).toThrow();
    expect(RISK_QUOTE_TYPES.RiskQuote.map((v) => v.name)).toEqual(Object.keys(quote));
  });
  it('enforces unsigned Solidity widths and clamps exactly', () => {
    for (const v of [-1, 0x1000000, 1.5]) expect(RiskQuoteSchema.safeParse({ ...quote, recommendedFeePips: v }).success).toBe(false);
    expect(RiskQuoteSchema.safeParse({ ...quote, validUntil: 1n << 64n }).success).toBe(false);
    expect(RiskQuoteSchema.safeParse({ ...quote, toxicityBps: -1n }).success).toBe(false);
    expect(RiskQuoteSchema.safeParse({ ...quote, extra: 1 }).success).toBe(false);
    expect([0, 499, 500, 3000, 10000, 10001, 0xffffff].map(clampFeePips)).toEqual([500, 500, 500, 3000, 10000, 10000, 10000]);
    expect(DEFAULT_FEE_PIPS).toBe(3000);
    expect(() => clampFeePips(NaN)).toThrow();
  });
});
describe('genomes and wire schemas', () => {
  it('hashes canonically across object key ordering and rejects unknown genes', () => {
    const reordered = Object.fromEntries(Object.entries(genome).reverse());
    expect(hashGenome(genome)).toBe(hashGenome(reordered as typeof genome));
    expect(hashGenome(genome)).toMatch(/^0x[\da-f]{64}$/);
    expect(hashGenome({ ...genome, generation: 1 })).not.toBe(hashGenome(genome));
    expect(AgentGenomeSchema.safeParse({ ...genome, surprise: 1 }).success).toBe(false);
  });
  it('validates all four versioned HCS schemas and rejects unexpected fields', () => {
    const samples = [
      [PnlLedgerEntrySchema, entry],
      [DecisionLogEntrySchema, { version: 1, agent: 'a', inputsHash: hash, promptHash: hash, model: 'm', output: { fee: 1 }, action: 'quote', guardrailStatus: 'allowed', ts: 1 }],
      [ReputationEntrySchema, { version: 1, agent: 'a', counterparty: 'c', score: 1, ts: 1 }],
      [EvolutionEntrySchema, { version: 1, epochId: 'e', step: 0, action: 'prune', txIds: [], ts: 1 }],
    ] as const;
    for (const [schema, value] of samples) {
      expect(schema.safeParse(value).success).toBe(true);
      expect(schema.safeParse({ ...value, version: 2 }).success).toBe(false);
      expect(schema.safeParse({ ...value, unexpected: 1 }).success).toBe(false);
    }
    expect(PnlLedgerEntrySchema.safeParse({ ...entry, trafficSource: undefined }).success).toBe(false);
    expect(PnlLedgerEntrySchema.safeParse({ ...entry, amount: -1 }).success).toBe(false);
  });
  it('validates the API response independently of onchain integer units', () => {
    expect(QuoteResponseSchema.safeParse({ agent: 'a.eth', pool: 'p', toxicity: 0.1, expectedSlippageBps: 12, volatility1h: 0.034, liquidationRisk: {}, recommendedFeePips: 4500, validUntil: 10, reasoningHash: hash, signature: `0x${'11'.repeat(65)}` }).success).toBe(true);
  });
});
describe('strict epoch accounting', () => {
  const options = { capitalAllocated: 100, builderControlledAddresses: ['0xBuilder'], asset: 'USDC', agent: 'a', epochId: 'e' };
  it('excludes every test and builder event including costs, without case bypass', () => {
    const entries: PnlLedgerEntry[] = [entry, ...(['inference', 'data', 'gas', 'hedgePnL'] as const).map((category) => ({ ...entry, kind: 'cost' as const, category, amount: 1 })), { ...entry, trafficSource: 'test', amount: 1000 }, { ...entry, counterparty: '0xbUiLdEr', amount: 500 }, { ...entry, kind: 'cost', category: 'gas', trafficSource: 'test', amount: 1000 }, { ...entry, kind: 'cost', category: 'gas', counterparty: '0xBUILDER', amount: 500 }];
    expect(computeEpochBooks(entries, options)).toEqual({ revenue: 10, inferenceCost: 1, dataCost: 1, gasCost: 1, hedgeLoss: 1, netPnl: 6, netMargin: 0.06, excludedTestRevenue: 1000, excludedBuilderRevenue: 500 });
  });
  it('separates agents and epochs, rejects mixed units and invalid capital', () => {
    expect(computeEpochBooks([{ ...entry, agent: 'other' }, { ...entry, epochId: 'other' }], options).revenue).toBe(0);
    expect(() => computeEpochBooks([{ ...entry, asset: 'HBAR' }], options)).toThrow('Mixed assets');
    for (const capitalAllocated of [0, -1, Infinity, NaN]) expect(() => computeEpochBooks([], { ...options, capitalAllocated })).toThrow();
    expect(computeEpochBooks([], options).netMargin).toBe(0);
    expect(computeEpochBooks([{ ...entry, kind: 'cost', category: 'hedgePnL' }], options).netMargin).toBe(-0.1);
  });
});
it('builds network-specific explorer URLs', () => {
  expect(hashscanUrl('testnet', 'account', '0.0.1')).toBe('https://hashscan.io/testnet/account/0.0.1');
  expect(etherscanUrl('sepolia', 'tx', hash)).toContain('sepolia.etherscan.io/tx/');
});
