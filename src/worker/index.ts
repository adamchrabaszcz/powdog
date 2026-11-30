// The Worker (#64, ADR 0002, 0012): serves each signed-in user their picks from the latest shared run,
// lets them set their home base, takes the collector's signed runs (#75) and watches for missed ones (#77).

import catalogue from '../../config/spots.json' with { type: 'json' };
import { parseHomeBase } from '../core/drive.ts';
import { latestView } from '../core/serve.ts';
import type { Catalogue } from '../core/spots.ts';
import type { AccessConfig, KeyLookup } from './access.ts';
import { type IdentityEnv, identity } from './identity.ts';
import { ingest } from './ingest.ts';
import { cloudflareStore } from './store.ts';
import { setHome } from './users.ts';
import { watchRuns } from './watch.ts';

export interface Env extends IdentityEnv {
  POWDOG: KVNamespace;
  /** The collector's signing key, a Worker secret (#75); unset until the owner adds it. */
  INGEST_KEY?: string;
  /** The owner's private ntfy topic for the missed-run alert, a Worker secret (#77). */
  NTFY_TOPIC?: string;
}

const ROUTES = ['GET /api/latest.json', 'PUT /api/me/home', 'POST /api/ingest'];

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
      if (!ROUTES.some((r) => r.endsWith(` ${pathname}`))) return reply(404, { error: 'not found' });
      if (!ROUTES.includes(route)) return reply(405, { error: 'method not allowed' });

      // Outside Access (ADR 0012): the signature is the gate, checked in ingest().
      if (route === 'POST /api/ingest') {
        const { status, body } = await ingest(request, env.INGEST_KEY, cloudflareStore(env.DB, env.POWDOG, now), now());
        return reply(status, body);
      }

      const caller = await getUser(request, env);
      if (!caller) return reply(403, { error: 'sign in through Cloudflare Access' });
      const { user } = caller;
      // A service token only reads, on every route present and future: changing anything needs the
      // person's own sign-in.
      if (caller.via !== 'browser' && request.method !== 'GET') return reply(403, { error: 'a service token can only read' });

      if (route === 'PUT /api/me/home') {
        const home = parseHomeBase(await request.json().catch(() => null));
        if (!home) return reply(400, { error: 'send {"lat": number, "lon": number}' });
        return reply(200, { home: await setHome(env.DB, user.id, home) });
      }

      const run = await cloudflareStore(env.DB, env.POWDOG).latest();
      if (!run) return reply(503, { error: 'no run stored yet' });
      return reply(200, latestView(run, { now: now(), home: user.home, spots, top: TOP }));
    },

    /** The hourly cron (wrangler.jsonc): the missed-run watch (#77). */
    async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
      await watchRuns(env.POWDOG, env.NTFY_TOPIC, now());
    },
  };
}

export default worker();
