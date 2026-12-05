import { NextResponse } from 'next/server';
import { privateKeyToAccount } from 'viem/accounts';
import { type Hex } from 'viem';
import {
  buildHashscanTopicUrl,
  buildHashscanTxUrl,
  getGatewayBaseUrl,
} from '@/lib/api';
import type { QuoteBuyResponse, SignedQuotePayload, X402AcceptOption } from '@/lib/types';

export const dynamic = 'force-dynamic';

interface QuoteBuyRequestBody {
  action?: 'inspect' | 'pay';
  pool?: string;
  side?: string;
  size?: string;
  agent?: string;
  mode?: 'external' | 'test';
  xPaymentHeader?: string;
}

export async function POST(request: Request): Promise<NextResponse<QuoteBuyResponse>> {
  let body: QuoteBuyRequestBody = {};
  try {
    body = (await request.json()) as QuoteBuyRequestBody;
  } catch {
    return NextResponse.json(
      {
        step: '402_inspection',
        mode: 'external',
        statusCode: 400,
        error: 'Invalid JSON request body.',
      },
      { status: 400 },
    );
  }

  const action = body.action ?? 'inspect';
  const pool = (body.pool ?? '').trim();
  // The gateway takes side=buy|sell; the UI speaks Uniswap swap direction.
  // zeroForOne sells token0 (ETH) for token1 (USDC); oneForZero buys token0.
  const rawSide = (body.side ?? 'zeroForOne').trim();
  const side = rawSide === 'zeroForOne' ? 'sell' : rawSide === 'oneForZero' ? 'buy' : rawSide;
  const size = (body.size ?? '1.0').trim();
  const agent = (body.agent ?? '').trim();
  const mode: 'external' | 'test' = body.mode === 'test' ? 'test' : 'external';

  const gatewayBase = getGatewayBaseUrl();
  const params = new URLSearchParams();
  if (pool) params.set('pool', pool);
  if (side) params.set('side', side);
  if (size) params.set('size', size);
  if (agent) params.set('agent', agent);
  if (mode === 'test') params.set('mode', 'test');

  const gatewayQuoteUrl = `${gatewayBase}/v1/quote?${params.toString()}`;
  const trafficNotice =
    mode === 'test'
      ? 'TEST TRAFFIC — EXCLUDED FROM JUDGE P&L (recorded on HCS with trafficClass=test)'
      : undefined;

  try {
    // Step 1: Always inspect live HTTP 402 Payment Required from x402 Gateway first
    const initialRes = await fetch(gatewayQuoteUrl, {
      method: 'GET',
      cache: 'no-store',
    });

    const initialBody = (await initialRes.json().catch(() => ({}))) as Record<string, unknown>;

    if (action === 'inspect') {
      const accepts = Array.isArray(initialBody.accepts)
        ? (initialBody.accepts as X402AcceptOption[])
        : [];
      return NextResponse.json({
        step: '402_inspection',
        mode,
        ...(trafficNotice ? { trafficNotice } : {}),
        statusCode: initialRes.status,
        paymentRequirements: {
          x402Version: Number(initialBody.x402Version ?? 1),
          accepts,
          ...(typeof initialBody.error === 'string' ? { error: initialBody.error } : {}),
        },
      });
    }

    // Step 2: Execute payment flow (either user wallet X-PAYMENT header OR capped test burner signature)
    let xPayment = (body.xPaymentHeader ?? '').trim();

    if (!xPayment && mode === 'test') {
      const accepts = Array.isArray(initialBody.accepts)
        ? (initialBody.accepts as X402AcceptOption[])
        : [];
      const option = accepts[0];

      const burnerPk =
        process.env.TEST_BURNER_PRIVATE_KEY ||
        process.env.X402_TEST_PAYER_PRIVATE_KEY ||
        process.env.HEDERA_OPERATOR_EVM_KEY ||
        '';

      if (!burnerPk || !burnerPk.startsWith('0x') || burnerPk.length !== 66) {
        return NextResponse.json(
          {
            step: '402_inspection',
            mode: 'test',
            trafficNotice,
            statusCode: 402,
            paymentRequirements: {
              x402Version: Number(initialBody.x402Version ?? 1),
              accepts,
            },
            error:
              'Test burner private key (TEST_BURNER_PRIVATE_KEY / X402_TEST_PAYER_PRIVATE_KEY) is not configured in server environment, or connect a browser wallet to sign X-PAYMENT.',
          },
          { status: 402 },
        );
      }

      const account = privateKeyToAccount(burnerPk as Hex);
      const nowSec = Math.floor(Date.now() / 1000);
      const authorizationPayload = {
        from: account.address,
        to: option?.payTo ?? account.address,
        value: option?.maxAmountRequired ?? '1000',
        validAfter: String(nowSec - 60),
        validBefore: String(nowSec + 300),
        nonce: `0x${Date.now().toString(16).padStart(64, '0')}` as Hex,
        mode: 'test',
        resource: option?.resource ?? gatewayQuoteUrl,
      };

      const signature = await account.signMessage({
        message: JSON.stringify(authorizationPayload),
      });

      const envelope = {
        x402Version: 1,
        scheme: option?.scheme ?? 'exact',
        network: option?.network ?? 'hedera-testnet',
        mode: 'test',
        payload: {
          signature,
          authorization: authorizationPayload,
        },
      };

      xPayment = Buffer.from(JSON.stringify(envelope), 'utf8').toString('base64');
    }

    if (!xPayment) {
      return NextResponse.json(
        {
          step: '402_inspection',
          mode,
          ...(trafficNotice ? { trafficNotice } : {}),
          statusCode: 400,
          error: 'Missing X-PAYMENT header from connected browser wallet.',
        },
        { status: 400 },
      );
    }

    const paidRes = await fetch(gatewayQuoteUrl, {
      method: 'GET',
      cache: 'no-store',
      headers: {
        'X-PAYMENT': xPayment,
        ...(mode === 'test' ? { 'X-DARWIN-TRAFFIC-MODE': 'test' } : {}),
      },
    });

    const paymentResponseHeader =
      paidRes.headers.get('PAYMENT-RESPONSE') ||
      paidRes.headers.get('X-PAYMENT-RESPONSE') ||
      null;

    const paidJson = (await paidRes.json().catch(() => ({}))) as Record<string, unknown>;

    if (!paidRes.ok) {
      return NextResponse.json(
        {
          step: '402_inspection',
          mode,
          ...(trafficNotice ? { trafficNotice } : {}),
          statusCode: paidRes.status,
          paymentRequirements: {
            x402Version: Number(paidJson.x402Version ?? 1),
            accepts: Array.isArray(paidJson.accepts)
              ? (paidJson.accepts as X402AcceptOption[])
              : [],
          },
          error:
            typeof paidJson.error === 'string'
              ? paidJson.error
              : `Gateway returned HTTP ${paidRes.status}`,
        },
        { status: paidRes.status },
      );
    }

    let decodedPaymentHeader: Record<string, unknown> = {};
    if (paymentResponseHeader) {
      try {
        decodedPaymentHeader = JSON.parse(
          Buffer.from(paymentResponseHeader, 'base64').toString('utf8'),
        ) as Record<string, unknown>;
      } catch {
        // header may already be JSON
        try {
          decodedPaymentHeader = JSON.parse(paymentResponseHeader) as Record<string, unknown>;
        } catch {
          decodedPaymentHeader = {};
        }
      }
    }

    const quoteRaw = (paidJson.quote ?? paidJson) as Record<string, unknown>;
    const quote: SignedQuotePayload = {
      poolId: String(quoteRaw.poolId ?? pool),
      agentNode: String(quoteRaw.agentNode ?? ''),
      agentEnsName: typeof quoteRaw.agentEnsName === 'string' ? quoteRaw.agentEnsName : agent,
      feeBps: Number(quoteRaw.feeBps ?? 0),
      expiry: Number(quoteRaw.expiry ?? 0),
      quoteId: String(quoteRaw.quoteId ?? quoteRaw.nonce ?? ''),
      nonce: typeof quoteRaw.nonce === 'string' ? quoteRaw.nonce : undefined,
      signature: String(quoteRaw.signature ?? ''),
      hookData: String(quoteRaw.hookData ?? ''),
      signerAddress: String(quoteRaw.signerAddress ?? ''),
    };

    const settlementTxHash =
      String(
        paidJson.settlementTxHash ??
          paidJson.txHash ??
          decodedPaymentHeader.txHash ??
          decodedPaymentHeader.transaction ??
          '',
      ) || null;

    const hcsSeqRaw =
      paidJson.hcsSequenceNumber ??
      (paidJson.hcs as Record<string, unknown> | undefined)?.sequenceNumber ??
      decodedPaymentHeader.hcsSequenceNumber;
    const hcsSequenceNumber = typeof hcsSeqRaw === 'number' ? hcsSeqRaw : null;

    const hcsTopicId =
      String(
        paidJson.hcsTopicId ??
          (paidJson.hcs as Record<string, unknown> | undefined)?.topicId ??
          process.env.HEDERA_PNL_TOPIC_ID ??
          '',
      ) || null;

    return NextResponse.json({
      step: 'settled',
      mode,
      ...(trafficNotice ? { trafficNotice } : {}),
      statusCode: paidRes.status,
      quote,
      paymentResponseHeader,
      settlementTxHash,
      hashscanTxUrl: settlementTxHash ? buildHashscanTxUrl(settlementTxHash) : null,
      hcsSequenceNumber,
      hashscanTopicUrl: hcsTopicId ? buildHashscanTopicUrl(hcsTopicId) : null,
    });
  } catch (err) {
    return NextResponse.json(
      {
        step: '402_inspection',
        mode,
        ...(trafficNotice ? { trafficNotice } : {}),
        statusCode: 503,
        error: `Live x402 gateway unreachable at ${gatewayQuoteUrl}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      },
      { status: 503 },
    );
  }
}
