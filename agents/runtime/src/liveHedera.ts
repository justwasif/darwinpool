import {
  AccountId,
  Client,
  ContractExecuteTransaction,
  ContractId,
  Hbar,
  PrivateKey,
  TokenAssociateTransaction,
  TokenId,
  TransferTransaction,
} from '@hashgraph/sdk';
import { encodeFunctionData, hexToBytes, type Address } from 'viem';
import {
  saucerSwapRouterAbi,
  type ExactInputSingleParams,
  type SaucerSwapRouterExecutor,
  type SwapExecutionReceipt,
} from './hedger.js';
import type { ParsedX402Challenge, X402PayerAdapter, X402PaymentReceipt } from './x402Buyer.js';

export class HederaX402Payer implements X402PayerAdapter {
  constructor(
    readonly client: Client,
    readonly agentAccountId: string,
    readonly agentPrivateKey: PrivateKey,
    readonly chain = 'hedera-testnet',
  ) {}

  async pay(challenge: ParsedX402Challenge): Promise<X402PaymentReceipt> {
    const asset = challenge.requirement.asset;
    const payTo = challenge.requirement.payTo;
    const tx = await new TransferTransaction()
      .addTokenTransfer(TokenId.fromString(asset), AccountId.fromString(this.agentAccountId), -Number(challenge.rawAmountAtomic))
      .addTokenTransfer(TokenId.fromString(asset), AccountId.fromString(payTo), Number(challenge.rawAmountAtomic))
      .freezeWith(this.client)
      .sign(this.agentPrivateKey);
    const response = await tx.execute(this.client);
    await response.getReceipt(this.client);
    const txId = response.transactionId.toString();
    return {
      paymentSignatureHeader: Buffer.from(
        JSON.stringify({
          txId,
          payer: this.agentAccountId,
          asset,
          amount: challenge.rawAmountAtomic.toString(),
          payTo,
        }),
      ).toString('base64'),
      txId,
      amountUsdc: challenge.amountUsdc,
      asset,
      payTo,
      chain: this.chain,
    };
  }
}

export class SaucerSwapHederaExecutor implements SaucerSwapRouterExecutor {
  constructor(
    readonly client: Client,
    readonly routerContractId: string,
    readonly signerKey?: PrivateKey,
  ) {}

  async exactInputSingle(_routerAddress: Address, params: ExactInputSingleParams): Promise<SwapExecutionReceipt> {
    const calldata = encodeFunctionData({
      abi: saucerSwapRouterAbi,
      functionName: 'exactInputSingle',
      args: [params],
    });
    let tx = new ContractExecuteTransaction()
      .setContractId(ContractId.fromString(this.routerContractId))
      .setGas(1_200_000)
      .setPayableAmount(Hbar.fromTinybars(params.amountIn.toString()))
      .setFunctionParameters(hexToBytes(calldata));
    if (this.signerKey) {
      tx = (await tx.freezeWith(this.client).sign(this.signerKey)) as ContractExecuteTransaction;
    }
    const response = await tx.execute(this.client);
    const record = await response.getRecord(this.client);
    const amountOut = BigInt(record.contractFunctionResult?.getUint256(0).toString() ?? '0');
    return { txId: response.transactionId.toString(), amountOut, gasCostUsdc: 0.01, realizedPnlUsdc: 0 };
  }
}

export async function associateHederaTokens(
  client: Client,
  accountId: string,
  accountKey: PrivateKey,
  tokenIds: readonly string[],
): Promise<string[]> {
  const done: string[] = [];
  for (const t of tokenIds) {
    try {
      const tx = await new TokenAssociateTransaction()
        .setAccountId(AccountId.fromString(accountId))
        .setTokenIds([TokenId.fromString(t)])
        .freezeWith(client)
        .sign(accountKey);
      const response = await tx.execute(client);
      await response.getReceipt(client);
      done.push(response.transactionId.toString());
    } catch (err) {
      if (err instanceof Error && err.message.includes('TOKEN_ALREADY_ASSOCIATED_TO_ACCOUNT')) continue;
      throw err;
    }
  }
  return done;
}
