import { NextResponse } from 'next/server';
import { getGatewayBaseUrl, getIndexerBaseUrl } from '@/lib/api';

export const dynamic = 'force-dynamic';

interface CloseEpochRequestBody {
  adminApiKey?: string;
  epochId?: number;
  dryRun?: boolean;
}

export async function POST(request: Request): Promise<NextResponse> {
  let body: CloseEpochRequestBody = {};
  try {
    body = (await request.json()) as CloseEpochRequestBody;
  } catch {
    body = {};
  }

  const adminKey =
    (body.adminApiKey ?? '').trim() ||
    request.headers.get('x-admin-api-key') ||
    process.env.ADMIN_API_KEY ||
    process.env.EVOLUTION_ADMIN_API_KEY ||
    '';

  if (!adminKey) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'Admin API key required (supply in form or configure ADMIN_API_KEY in server environment).',
      },
      { status: 401 },
    );
  }

  // Try Indexer /v1/evolution/close-epoch first, then fallback to Gateway /v1/evolution/close-epoch
  const endpoints = [
    `${getIndexerBaseUrl()}/v1/evolution/close-epoch`,
    `${getGatewayBaseUrl()}/v1/evolution/close-epoch`,
  ];

  let lastError = 'Close-epoch service unreachable';
  let lastStatus = 503;

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-api-key': adminKey,
        },
        body: JSON.stringify({
          ...(typeof body.epochId === 'number' ? { epochId: body.epochId } : {}),
          ...(typeof body.dryRun === 'boolean' ? { dryRun: body.dryRun } : {}),
        }),
      });

      if (response.status === 404) {
        lastStatus = 404;
        lastError = `Endpoint not found at ${endpoint}`;
        continue;
      }

      const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (!response.ok) {
        return NextResponse.json(
          {
            ok: false,
            endpoint,
            error:
              typeof data.error === 'string'
                ? data.error
                : `HTTP ${response.status} from ${endpoint}`,
            details: data,
          },
          { status: response.status },
        );
      }

      return NextResponse.json({
        ok: true,
        endpoint,
        result: data,
      });
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return NextResponse.json(
    {
      ok: false,
      error: `Failed to triggerPOST /v1/evolution/close-epoch: ${lastError}`,
    },
    { status: lastStatus },
  );
}
