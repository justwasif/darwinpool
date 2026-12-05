import { timingSafeEqual } from 'node:crypto';
import type { EvolutionEngine } from './engine.js';

export interface AdminHandlerOptions {
  engine: Pick<EvolutionEngine, 'closeEpoch' | 'listEpochs'>;
  adminApiKey: string;
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) {
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function createAdminCloseEpochHandler(options: AdminHandlerOptions): (req: Request) => Promise<Response> {
  if (!options.adminApiKey) throw new Error('adminApiKey is required');
  let running = false;

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const bearer = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
    const supplied = req.headers.get('x-admin-api-key') ?? bearer;
    if (!supplied || !safeEqual(supplied, options.adminApiKey)) return json(401, { error: 'unauthorized' });

    if (req.method === 'GET' && url.pathname === '/v1/evolution/epochs') {
      return json(200, { epochs: options.engine.listEpochs() });
    }
    if (req.method === 'POST' && url.pathname === '/v1/evolution/close-epoch') {
      if (running) return json(409, { error: 'epoch close already running' });
      running = true;
      try {
        let body: { epochId?: string; nowTs?: number } = {};
        try {
          body = (await req.json()) as typeof body;
        } catch {
          body = {};
        }
        const report = await options.engine.closeEpoch({
          ...(body.epochId ? { epochId: body.epochId } : {}),
          ...(typeof body.nowTs === 'number' ? { nowTs: body.nowTs } : {}),
        });
        return json(200, report);
      } catch (e) {
        return json(500, { error: e instanceof Error ? e.message : String(e) });
      } finally {
        running = false;
      }
    }
    return json(404, { error: 'not found' });
  };
}
