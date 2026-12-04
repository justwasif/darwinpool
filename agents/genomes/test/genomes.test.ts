import { describe, expect, it } from 'vitest';
import { AgentGenomeSchema, hashGenome } from '@darwinpool/shared';
import { STARTING_GENOMES, getStartingGenome, listStartingGenomes, MOMENTUM_01_GENOME, MEANREV_02_GENOME, NAIVE_03_GENOME, hashStartingGenomes, hashGenomeSet } from '../src/index.js';

type G = typeof NAIVE_03_GENOME;
const spend = (g: G) => g.spendingPolicy.maxInferenceCostPerQuoteUsdc / g.llmCallCadence;

describe('starting genomes', () => {
  it('parse against AgentGenomeSchema with the spec ENS names', () => {
    expect(STARTING_GENOMES.map((g) => AgentGenomeSchema.parse(g).name)).toEqual([
      'momentum-01.fleet.darwinpool.eth', 'meanrev-02.fleet.darwinpool.eth', 'naive-03.fleet.darwinpool.eth',
    ]);
    for (const g of STARTING_GENOMES) { expect(g.generation).toBe(0); expect(g.parentId).toBeNull(); }
  });
  it('have distinct cost and strategy profiles', () => {
    expect(NAIVE_03_GENOME.llmCallCadence).toBe(1);
    expect(MEANREV_02_GENOME.llmCallCadence).toBeGreaterThan(MOMENTUM_01_GENOME.llmCallCadence);
    expect(spend(MEANREV_02_GENOME)).toBeLessThan(spend(MOMENTUM_01_GENOME));
    expect(spend(MOMENTUM_01_GENOME)).toBeLessThan(spend(NAIVE_03_GENOME));
    expect(MOMENTUM_01_GENOME.featureWeights.newsSentiment).toBeGreaterThan(MEANREV_02_GENOME.featureWeights.newsSentiment);
    expect(MOMENTUM_01_GENOME.featureWeights.orderFlowImbalance).toBeGreaterThan(MEANREV_02_GENOME.featureWeights.orderFlowImbalance);
    expect(MEANREV_02_GENOME.featureWeights.volatility).toBeGreaterThan(MOMENTUM_01_GENOME.featureWeights.volatility);
    expect(MEANREV_02_GENOME.hedgingPolicy.toxicityTrigger).toBeLessThan(MOMENTUM_01_GENOME.hedgingPolicy.toxicityTrigger);
    expect(new Set(STARTING_GENOMES.map((g) => JSON.stringify([g.featureWeights, g.spendingPolicy, g.hedgingPolicy]))).size).toBe(3);
  });
  it('lookup by id or full name; unknown throws; copies are isolated', () => {
    expect(getStartingGenome('momentum-01').id).toBe('momentum-01');
    expect(getStartingGenome('meanrev-02.fleet.darwinpool.eth').id).toBe('meanrev-02');
    expect(() => getStartingGenome('nope')).toThrow(/Unknown/);
    const c = getStartingGenome('naive-03'); c.riskAppetite = 0;
    expect(getStartingGenome('naive-03').riskAppetite).toBe(0.5);
    expect(listStartingGenomes()).toHaveLength(3);
  });
  it('hashes are deterministic, distinct and order-independent', () => {
    const a = hashStartingGenomes();
    expect(a).toEqual(hashStartingGenomes());
    expect(new Set(Object.values(a)).size).toBe(3);
    expect(a['naive-03']).toBe(hashGenome(getStartingGenome('naive-03')));
    expect(hashGenomeSet([...STARTING_GENOMES].reverse())).toBe(hashGenomeSet(STARTING_GENOMES));
  });
});
