import { TopicCreateTransaction, TopicMessageSubmitTransaction, type Client, type PrivateKey } from '@hashgraph/sdk';
import { PnlLedgerEntrySchema, DecisionLogEntrySchema, ReputationEntrySchema, EvolutionEntrySchema, type PnlLedgerEntry, type DecisionLogEntry, type ReputationEntry, type EvolutionEntry } from '@darwinpool/shared';
import { MirrorNodeClient } from './mirror.js';
export type FleetTopics = Record<'PNL_LEDGER' | 'DECISIONS' | 'REPUTATION' | 'EVOLUTION', string>;
export class HcsLedgerClient {
  constructor(readonly client: Client, readonly mirror: MirrorNodeClient, readonly topics: Partial<FleetTopics> = {}, readonly submitKey?: PrivateKey) {}
  async createFleetTopics(existing: Partial<FleetTopics> = this.topics): Promise<FleetTopics> {
    const result = { ...existing };
    const publicKey = this.submitKey?.publicKey ?? this.client.operatorPublicKey;
    if (!publicKey) throw new Error('Authenticated HCS topics require an operator or submit key');
    for (const name of ['PNL_LEDGER', 'DECISIONS', 'REPUTATION', 'EVOLUTION'] as const) {
      if (result[name]) continue;
      const response = await new TopicCreateTransaction().setTopicMemo(`DarwinPool:${name}:v1`).setSubmitKey(publicKey).execute(this.client);
      const receipt = await response.getReceipt(this.client);
      if (!receipt.topicId) throw new Error('Missing topic ID');
      result[name] = receipt.topicId.toString();
      this.topics[name] = result[name];
    }
    return result as FleetTopics;
  }
  private async publish(topic: keyof FleetTopics, entry: unknown) {
    const id = this.topics[topic];
    if (!id) throw new Error(`Missing HCS topic ${topic}`);
    const bytes = Buffer.from(JSON.stringify(entry));
    // Keep each ledger event atomic; larger records must be stored externally and referenced by hash.
    if (bytes.length > 1024) throw new Error('HCS entry exceeds the atomic 1024-byte message limit');
    let tx = new TopicMessageSubmitTransaction().setTopicId(id).setMessage(bytes).setMaxChunks(1);
    if (this.submitKey) tx = await tx.freezeWith(this.client).sign(this.submitKey);
    const response = await tx.execute(this.client);
    const receipt = await response.getReceipt(this.client);
    return { txId: response.transactionId.toString(), sequenceNumber: receipt.topicSequenceNumber?.toString() };
  }
  publishPnlEntry(entry: PnlLedgerEntry) { return this.publish('PNL_LEDGER', PnlLedgerEntrySchema.parse(entry)); }
  publishDecisionEntry(entry: DecisionLogEntry) { return this.publish('DECISIONS', DecisionLogEntrySchema.parse(entry)); }
  publishReputationEntry(entry: ReputationEntry) { return this.publish('REPUTATION', ReputationEntrySchema.parse(entry)); }
  publishEvolutionEntry(entry: EvolutionEntry) { return this.publish('EVOLUTION', EvolutionEntrySchema.parse(entry)); }
  readTopicMessages(id: string, afterSequence = 0) { return this.mirror.readTopicMessages(id, afterSequence); }
}
