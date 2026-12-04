import { AccountBalanceQuery, AccountCreateTransaction, AccountId, Hbar, HbarUnit, PrivateKey, TokenAssociateTransaction, TransferTransaction, type Client, type Transaction } from '@hashgraph/sdk';
export class HederaAccountManager {
  constructor(readonly client: Client) {}
  private async submit(tx: Transaction, key?: PrivateKey) {
    if (key) await tx.freezeWith(this.client).sign(key);
    const response = await tx.execute(this.client);
    const receipt = await response.getReceipt(this.client);
    return { txId: response.transactionId.toString(), receipt };
  }
  async createAgentAccount(initialHbar: number, maxAutomaticTokenAssociations = 1) {
    if (!Number.isFinite(initialHbar) || initialHbar < 0 || !Number.isInteger(maxAutomaticTokenAssociations) || maxAutomaticTokenAssociations < 1) throw new Error('Invalid account funding or associations');
    const key = PrivateKey.generateECDSA();
    const result = await this.submit(new AccountCreateTransaction().setKeyWithoutAlias(key.publicKey).setInitialBalance(new Hbar(initialHbar)).setMaxAutomaticTokenAssociations(maxAutomaticTokenAssociations));
    if (!result.receipt.accountId) throw new Error('Account creation receipt has no account ID');
    return { accountId: result.receipt.accountId.toString(), key, txId: result.txId };
  }
  associateToken(accountId: string, tokenId: string, key: PrivateKey) {
    return this.submit(new TokenAssociateTransaction().setAccountId(accountId).setTokenIds([tokenId]), key);
  }
  async getBalances(accountId: string) {
    const balance = await new AccountBalanceQuery().setAccountId(accountId).execute(this.client);
    const tokens: Record<string, bigint> = {};
    for (const [id, value] of balance.tokens ?? []) tokens[id.toString()] = BigInt(value.toString());
    return { hbarTinybars: BigInt(balance.hbars.toTinybars().toString()), tokens };
  }
  transferHbar(from: string, to: string, tinybars: bigint, key: PrivateKey) {
    if (tinybars <= 0n) throw new Error('Transfer amount must be positive');
    return this.submit(new TransferTransaction().addHbarTransfer(from, Hbar.fromTinybars((-tinybars).toString())).addHbarTransfer(to, Hbar.fromTinybars(tinybars.toString())), key);
  }
  transferToken(tokenId: string, from: string, to: string, amount: bigint, key: PrivateKey) {
    if (amount <= 0n || amount > 9223372036854775807n) throw new Error('Invalid token amount');
    return this.submit(new TransferTransaction().addTokenTransfer(tokenId, from, -amount).addTokenTransfer(tokenId, to, amount), key);
  }
  async sweepToTreasury(agent: string, treasury: string, usdcTokenId: string, key: PrivateKey, feeBufferTinybars = 100_000_000n) {
    if (AccountId.fromString(agent).toString() === AccountId.fromString(treasury).toString() || feeBufferTinybars <= 0n) throw new Error('Invalid treasury or fee buffer');
    const balances = await this.getBalances(agent);
    const usdc = balances.tokens[usdcTokenId] ?? 0n;
    const hbar = balances.hbarTinybars > feeBufferTinybars ? balances.hbarTinybars - feeBufferTinybars : 0n;
    if (usdc === 0n && hbar === 0n) return { txId: null, sweptUsdc: 0n, sweptTinybars: 0n };
    const tx = new TransferTransaction().setMaxTransactionFee(new Hbar(feeBufferTinybars.toString(), HbarUnit.Tinybar));
    if (usdc > 0n) tx.addTokenTransfer(usdcTokenId, agent, -usdc).addTokenTransfer(usdcTokenId, treasury, usdc);
    if (hbar > 0n) tx.addHbarTransfer(agent, Hbar.fromTinybars((-hbar).toString())).addHbarTransfer(treasury, Hbar.fromTinybars(hbar.toString()));
    const result = await this.submit(tx, key);
    return { txId: result.txId, sweptUsdc: usdc, sweptTinybars: hbar };
  }
}
