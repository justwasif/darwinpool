import { hashCanonical, hashGenome, type AgentGenome } from '@darwinpool/shared';
import { STARTING_GENOMES } from './genomes.js';

export { hashGenome };

export function hashStartingGenomes(): Record<string, string> {
  return Object.fromEntries(STARTING_GENOMES.map((g) => [g.id, hashGenome(g)]));
}

export function hashGenomeSet(genomes: readonly AgentGenome[]): string {
  return hashCanonical(genomes.map((g) => hashGenome(g)).sort());
}
