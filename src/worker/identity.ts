// Who is asking, in one place (#64, ADR 0009, 0010): today Cloudflare Access; replacing it with our own
// sign-in changes this file only.

import { type AccessConfig, type KeyLookup, accessIdentity, accessKeys } from './access.ts';
import { type User, userFor, userForServiceToken } from './users.ts';

export interface IdentityEnv {
  DB: D1Database;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
}

/**
 * A signed-in person (`browser`), or a service token linked to them (`service-token`, the menu bar, #25),
 * which may only read: a key kept on a Mac can't change anyone's settings.
 */
export interface Caller {
  user: User;
  via: 'browser' | 'service-token';
}

export type GetUser = (request: Request, env: IdentityEnv) => Promise<Caller | null>;

/** `getUser`, with its clock and Access keys passed in so tests can fake them; keys are cached per isolate. */
export function identity(deps: { now: () => number; keys?: (cfg: AccessConfig) => KeyLookup }): GetUser {
  const keysFor = deps.keys ?? ((cfg: AccessConfig) => accessKeys(cfg.teamDomain, fetch, deps.now));
  const lookups = new Map<string, KeyLookup>();
  return async (request, env) => {
    const cfg = { teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD };
    if (!lookups.has(cfg.teamDomain)) lookups.set(cfg.teamDomain, keysFor(cfg));
    const who = await accessIdentity(request.headers.get('Cf-Access-Jwt-Assertion'), cfg, lookups.get(cfg.teamDomain)!, deps.now());
    if (!who) return null;
    if ('email' in who) return { user: await userFor(env.DB, who.email, deps.now()), via: 'browser' };
    const user = await userForServiceToken(env.DB, who.serviceToken);
    return user ? { user, via: 'service-token' } : null;
  };
}
