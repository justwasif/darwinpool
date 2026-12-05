import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { AccountId, PrivateKey, TransferTransaction, TokenId } from '@hashgraph/sdk';
import { HcsLedgerClient, HederaClientFactory, MirrorNodeClient } from '@darwinpool/hedera';
import type { AgentGenome } from '@darwinpool/shared';
import type { Address } from 'viem';
import { GuardrailEngine } from './guardrails.js';
import { SaucerSwapV2Hedger } from './hedger.js';
import { associateHederaTokens, SaucerSwapHederaExecutor } from './liveHedera.js';

const USDC = '0.0.429274';
const WHBAR = '0.0.15058';
const AGENT = 'meanrev-02.fleet.darwinpool.eth';
const EPOCH = 'epoch-0';
const MEANREV_02_HEDGING_POLICY: AgentGenome['hedgingPolicy'] = {
  toxicityTrigger: 0.35,
  maxHedgeFraction: 0.8,
  perTradeCapUsdc: 40,
  perEpochCapUsdc: 300,
  humanApprovalThresholdUsdc: 25,
};

const env: Record<string, string | undefined> = parseEnv(
  readFileSync(new URL('../../../.env.local', import.meta.url), 'utf8'),
);

function req(name: string): string {
  const v = env[name];
  if (!v || v.trim() === '') throw new Error(`${name} is required in .env.local`);
  return v.trim();
}

const ecdsa = (hex: string): PrivateKey => PrivateKey.fromStringECDSA(hex.replace(/^0x/, ''));

async function main(): Promise<void> {
  const operatorId = req('HEDERA_OPERATOR_ACCOUNT_ID');
  const operatorKey = req('HEDERA_OPERATOR_PRIVATE_KEY');
  const operatorClient = HederaClientFactory.create({ network: 'testnet', operatorId, operatorKey });
  const meanrevId = req('MEANREV_02_HEDERA_ACCOUNT_ID');
  const meanrevKey = req('MEANREV_02_HEDERA_PRIVATE_KEY');
  const meanrevClient = HederaClientFactory.create({ network: 'testnet', operatorId: meanrevId, operatorKey: meanrevKey });

  try {
    const hcs = new HcsLedgerClient(operatorClient, new MirrorNodeClient('testnet'), {
      PNL_LEDGER: req('HCS_PNL_LEDGER_TOPIC_ID'),
      DECISIONS: req('HCS_DECISIONS_TOPIC_ID'),
      REPUTATION: req('HCS_REPUTATION_TOPIC_ID'),
      EVOLUTION: req('HCS_EVOLUTION_TOPIC_ID'),
    });

    const accounts: Array<[string, string]> = [
      [operatorId, operatorKey],
      [req('HEDERA_TREASURY_ACCOUNT_ID'), req('HEDERA_TREASURY_PRIVATE_KEY')],
      [req('MOMENTUM_01_HEDERA_ACCOUNT_ID'), req('MOMENTUM_01_HEDERA_PRIVATE_KEY')],
      [meanrevId, meanrevKey],
      [req('NAIVE_03_HEDERA_ACCOUNT_ID'), req('NAIVE_03_HEDERA_PRIVATE_KEY')],
    ];
    const associationTxIds: string[] = [];
    for (const [id, key] of accounts) {
      associationTxIds.push(...(await associateHederaTokens(operatorClient, id, ecdsa(key), [USDC, WHBAR])));
    }

    const guardrails = new GuardrailEngine({ agent: AGENT, policy: MEANREV_02_HEDGING_POLICY, hcs, epochId: EPOCH });
    const executor = new SaucerSwapHederaExecutor(meanrevClient, env.SAUCERSWAP_ROUTER_ADDRESS ?? '0.0.1414040');
    const hedger = new SaucerSwapV2Hedger({
      agent: AGENT,
      network: 'testnet',
      recipient: ('0x' + AccountId.fromString(meanrevId).toSolidityAddress()) as Address,
      guardrails,
      executor,
      hcs,
      trafficSource: 'test',
      epochId: EPOCH,
    });

    const placed = await hedger.placeOrder({
      side: 'sell',
      tokenIn: '0x0000000000000000000000000000000000003aD2',
      tokenOut: '0x0000000000000000000000000000000000068cda',
      fee: 1500,
      amountIn: 1_000_000_000n,
      amountOutMinimum: 1n,
      notionalUsdc: 0.45,
      triggerPrice: 999999,
      triggerToxicity: 0.35,
    });

    const summary = await hedger.evaluateTriggers({ markPrice: 1, toxicity: 0.65 });
    const order = hedger.getOrder(placed.order.id);
    const swapTxId = order?.txId;

    let amountOut = 0n;
    if (swapTxId) {
      const mirrorId = swapTxId.replace('@', '-').replace(/\.(\d+)$/, '-$1');
      for (let i = 0; i < 8 && amountOut === 0n; i += 1) {
        if (i > 0) await new Promise((r) => setTimeout(r, 1500));
        const res = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/transactions/${mirrorId}`).catch(() => undefined);
        if (!res?.ok) continue;
        const record = (await res.json()) as {
          transactions?: Array<{ token_transfers?: Array<{ token_id: string; account: string; amount: number }> }>;
        };
        const t = record.transactions?.[0]?.token_transfers?.find((x) => x.token_id === USDC && x.account === meanrevId);
        if (t && t.amount > 0) amountOut = BigInt(t.amount);
      }
    }

    const distributionTxIds: string[] = [];
    if (amountOut >= 150_000n) {
      for (const to of [req('MOMENTUM_01_HEDERA_ACCOUNT_ID'), req('NAIVE_03_HEDERA_ACCOUNT_ID')]) {
        const tx = await new TransferTransaction()
          .addTokenTransfer(TokenId.fromString(USDC), AccountId.fromString(meanrevId), -50_000)
          .addTokenTransfer(TokenId.fromString(USDC), AccountId.fromString(to), 50_000)
          .execute(meanrevClient);
        await tx.getReceipt(meanrevClient);
        distributionTxIds.push(tx.transactionId.toString());
      }
    }

    const hash = (id: string | undefined): string | null =>
      id ? `https://hashscan.io/testnet/transaction/${id}` : null;
    console.log(
      JSON.stringify(
        {
          orderId: placed.order.id,
          orderStatus: order?.status,
          triggered: summary,
          swapTxId,
          amountOutUsdc: Number(amountOut) / 1e6,
          placeHcsTxId: placed.hcsTxId,
          associationTxIds,
          distributionTxIds,
          hashscan: {
            swap: hash(swapTxId),
            place: hash(placed.hcsTxId),
            distribution: distributionTxIds.map((t) => hash(t)),
          },
        },
        null,
        2,
      ),
    );
  } finally {
    operatorClient.close();
    meanrevClient.close();
  }
}

main().catch((err: unknown) => {
  console.error('[runHedge] failed:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
