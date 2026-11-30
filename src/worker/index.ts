// The Worker (#64, ADR 0002, 0012): serves each signed-in user their picks from the latest shared run,
// and lets them set their home base. The collector's ingest endpoint comes with #63.

import catalogue from '../../config/spots.json' with { type: 'json' };
import { parseHomeBase } from '../core/drive.ts';
import { latestView } from '../core/serve.ts';
import type { Catalogue } from '../core/spots.ts';
import type { AccessConfig, KeyLookup } from './access.ts';
import { type IdentityEnv, identity } from './identity.ts';
import { cloudflareStore } from './store.ts';
import { setHome } from './users.ts';

export interface Env extends IdentityEnv {
  POWDOG: KVNamespace;
}

/** Top spots per mode and day, as in the local command. */
const TOP = 3;

const { spots } = catalogue as Catalogue;

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    // Personal: never cached by Cloudflare or a browser cache shared with others.
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
  });

/** The Worker, with its clock and Access keys passed in so tests can fake them. */
export function worker(deps: { now?: () => number; keys?: (cfg: AccessConfig) => KeyLookup } = {}) {
  const now = deps.now ?? (() => Date.now());
  const getUser = identity(deps.keys ? { now, keys: deps.keys } : { now });

  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const { pathname } = new URL(request.url);
      const route = `${request.method} ${pathname}`;
      if (pathname !== '/api/latest.json' && pathname !== '/api/me/home') return reply(404, { error: 'not found' });
      if (route !== 'GET /api/latest.json' && route !== 'PUT /api/me/home') return reply(405, { error: 'method not allowed' });

      const user = await getUser(request, env);
      if (!user) return reply(403, { error: 'sign in through Cloudflare Access' });

      if (route === 'PUT /api/me/home') {
        const home = parseHomeBase(await request.json().catch(() => null));
        if (!home) return reply(400, { error: 'send {"lat": number, "lon": number}' });
        return reply(200, { home: await setHome(env.DB, user.id, home) });
      }

      const run = await cloudflareStore(env.DB, env.POWDOG).latest();
      if (!run) return reply(503, { error: 'no run stored yet' });
      return reply(200, latestView(run, { now: now(), home: user.home, spots, top: TOP }));
    },
  };
}

export default worker();
