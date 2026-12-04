import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountBalanceQuery, AccountCreateTransaction, AccountId, Client, Hbar, PrivateKey, TokenAssociateTransaction, TokenId, TopicCreateTransaction, TopicId, TopicMessageSubmitTransaction, Transaction, TransferTransaction } from '@hashgraph/sdk';
import { HederaClientFactory } from '../src/client.js';
import { HederaAccountManager } from '../src/accounts.js';
import { HcsLedgerClient } from '../src/hcs.js';
import { MirrorNodeClient } from '../src/mirror.js';
const clients: Client[] = [];
const makeClient = () => { const c = HederaClientFactory.create({ network: 'testnet', operatorId: '0.0.100', operatorKey: PrivateKey.generateECDSA() }); clients.push(c); return c; };
afterEach(() => { vi.restoreAllMocks(); for (const c of clients.splice(0)) c.close(); });
const receipt = { accountId: AccountId.fromString('0.0.101'), topicId: TopicId.fromString('0.0.200'), topicSequenceNumber: 1n };
function transport() {
  return vi.spyOn(Transaction.prototype, 'execute').mockResolvedValue({ transactionId: { toString: () => '0.0.100@1.1' }, getReceipt: vi.fn().mockResolvedValue(receipt) } as never);
}
describe('Hedera clients and account transactions', () => {
  it('configures ECDSA operators on both networks', () => {
    for (const network of ['testnet', 'mainnet'] as const) {
      const client = HederaClientFactory.create({ network, operatorId: '0.0.100', operatorKey: PrivateKey.generateECDSA().toStringRaw() }); clients.push(client);
      expect(client.operatorAccountId?.toString()).toBe('0.0.100');
      expect(client.operatorPublicKey?.type).toBe('secp256k1');
    }
    expect(() => HederaClientFactory.create({ network: 'testnet', operatorId: '0.0.100', operatorKey: PrivateKey.generateED25519() })).toThrow('ECDSA');
  });
  it('creates a funded ECDSA agent with USDC automatic association', async () => {
    const execute = transport();
    const manager = new HederaAccountManager(makeClient());
    const created = await manager.createAgentAccount(2);
    expect(created.accountId).toBe('0.0.101');
    expect(created.key.type).toBe('secp256k1');
    const tx = execute.mock.instances[0] as AccountCreateTransaction;
    expect(tx.initialBalance?.toTinybars().toString()).toBe('200000000');
    expect(tx.maxAutomaticTokenAssociations?.toString()).toBe('1');
    await expect(manager.createAgentAccount(-1)).rejects.toThrow('Invalid');
  });
  it('associates tokens and signs exact integer transfers', async () => {
    const execute = transport(); const manager = new HederaAccountManager(makeClient()); const key = PrivateKey.generateECDSA();
    await manager.associateToken('0.0.101', '0.0.300', key);
    expect((execute.mock.instances[0] as TokenAssociateTransaction).tokenIds?.[0]?.toString()).toBe('0.0.300');
    await manager.transferToken('0.0.300', '0.0.101', '0.0.102', 123456789012345n, key);
    expect((execute.mock.instances[1] as TransferTransaction).tokenTransfers?.get(TokenId.fromString('0.0.300'))?.get(AccountId.fromString('0.0.101'))?.toString()).toBe('-123456789012345');
    await manager.transferHbar('0.0.101', '0.0.102', 100n, key);
    expect((execute.mock.instances[2] as TransferTransaction).hbarTransfers.get(AccountId.fromString('0.0.101'))?.toTinybars().toString()).toBe('-100');
    expect(() => manager.transferToken('0.0.300', '0.0.101', '0.0.102', -1n, key)).toThrow();
    expect(() => manager.transferHbar('0.0.101', '0.0.102', 0n, key)).toThrow();
  });
  it('queries exact balances and atomically sweeps USDC and HBAR leaving the fee reserve', async () => {
    vi.spyOn(AccountBalanceQuery.prototype, 'execute').mockResolvedValue({ hbars: Hbar.fromTinybars('500000000'), tokens: new Map([[TokenId.fromString('0.0.300'), 200n]]) } as never);
    const execute = transport(); const manager = new HederaAccountManager(makeClient());
    expect(await manager.getBalances('0.0.101')).toEqual({ hbarTinybars: 500000000n, tokens: { '0.0.300': 200n } });
    const result = await manager.sweepToTreasury('0.0.101', '0.0.102', '0.0.300', PrivateKey.generateECDSA());
    expect(result).toMatchObject({ sweptUsdc: 200n, sweptTinybars: 400000000n });
    expect(execute).toHaveBeenCalledTimes(1);
    const tx = execute.mock.instances[0] as TransferTransaction;
    expect(tx.hbarTransfers.get(AccountId.fromString('0.0.101'))?.toTinybars().toString()).toBe('-400000000');
    expect(tx.maxTransactionFee?.toTinybars().toString()).toBe('100000000');
  });
  it('skips an empty sweep and never sends a negative balance', async () => {
    vi.spyOn(AccountBalanceQuery.prototype, 'execute').mockResolvedValue({ hbars: Hbar.fromTinybars('10'), tokens: new Map() } as never);
    const execute = transport(); const manager = new HederaAccountManager(makeClient());
    expect(await manager.sweepToTreasury('0.0.101', '0.0.102', '0.0.300', PrivateKey.generateECDSA())).toMatchObject({ txId: null });
    expect(execute).not.toHaveBeenCalled();
    await expect(manager.sweepToTreasury('0.0.101', '0.0.101', '0.0.300', PrivateKey.generateECDSA())).rejects.toThrow('Invalid');
  });
  it('propagates failed receipts rather than reporting success', async () => {
    transport().mockResolvedValue({ getReceipt: vi.fn().mockRejectedValue(new Error('INSUFFICIENT_PAYER_BALANCE')) } as never);
    await expect(new HederaAccountManager(makeClient()).createAgentAccount(1)).rejects.toThrow('INSUFFICIENT');
  });
});
describe('authenticated atomic HCS ledger', () => {
  const topics = { PNL_LEDGER: '0.0.201', DECISIONS: '0.0.202', REPUTATION: '0.0.203', EVOLUTION: '0.0.204' };
  const pnl = { version: 1 as const, agent: 'a', kind: 'revenue' as const, category: 'quote' as const, amount: 1, asset: 'USDC', counterparty: 'buyer', txId: 'tx', chain: 'hedera', ts: 1, trafficSource: 'external' as const };
  it('creates four submit-key-protected topics and resumes existing IDs', async () => {
    const execute = transport(); const c = makeClient(); const ledger = new HcsLedgerClient(c, new MirrorNodeClient('testnet'));
    expect(Object.keys(await ledger.createFleetTopics())).toHaveLength(4);
    expect(execute).toHaveBeenCalledTimes(4);
    expect((execute.mock.instances[0] as TopicCreateTransaction).submitKey?.toString()).toBe(c.operatorPublicKey?.toString());
    await ledger.createFleetTopics(); expect(execute).toHaveBeenCalledTimes(4);
  });
  it('validates and publishes all four message types to correct topics', async () => {
    const execute = transport(); const ledger = new HcsLedgerClient(makeClient(), new MirrorNodeClient('testnet'), topics, PrivateKey.generateECDSA()); const hash = `0x${'11'.repeat(32)}` as const;
    await ledger.publishPnlEntry(pnl);
    await ledger.publishDecisionEntry({ version: 1, agent: 'a', inputsHash: hash, promptHash: hash, model: 'm', output: {}, action: 'quote', guardrailStatus: 'allowed', ts: 1 });
    await ledger.publishReputationEntry({ version: 1, agent: 'a', counterparty: 'b', score: 1, ts: 1 });
    await ledger.publishEvolutionEntry({ version: 1, epochId: 'e', step: 1, action: 'prune', txIds: [], ts: 1 });
    expect(execute.mock.instances.map((tx) => (tx as TopicMessageSubmitTransaction).topicId?.toString())).toEqual(Object.values(topics));
    expect(JSON.parse(Buffer.from((execute.mock.instances[0] as TopicMessageSubmitTransaction).message!).toString())).toEqual(pnl);
  });
  it('rejects invalid schemas, missing topics and oversized UTF8 records before transport', async () => {
    const execute = transport(); const client = makeClient(); const ledger = new HcsLedgerClient(client, new MirrorNodeClient('testnet'), topics);
    expect(() => ledger.publishPnlEntry({ ...pnl, amount: -1 })).toThrow();
    await expect(ledger.publishPnlEntry({ ...pnl, agent: '😀'.repeat(1024) })).rejects.toThrow('1024');
    await expect(new HcsLedgerClient(client, new MirrorNodeClient('testnet')).publishPnlEntry(pnl)).rejects.toThrow('Missing');
    expect(execute).not.toHaveBeenCalled();
  });
});
