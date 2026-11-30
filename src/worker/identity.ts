// Who is asking, in one place (#64, ADR 0009, 0010): today Cloudflare Access; replacing it with our own
// sign-in changes this file only.

import { type AccessConfig, type KeyLookup, accessEmail, accessKeys } from './access.ts';
import { type User, userFor } from './users.ts';

export interface IdentityEnv {
  DB: D1Database;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
}

export type GetUser = (request: Request, env: IdentityEnv) => Promise<User | null>;

/** `getUser`, with its clock and Access keys passed in so tests can fake them; keys are cached per isolate. */
export function identity(deps: { now: () => number; keys?: (cfg: AccessConfig) => KeyLookup }): GetUser {
  const keysFor = deps.keys ?? ((cfg: AccessConfig) => accessKeys(cfg.teamDomain, fetch, deps.now));
  const lookups = new Map<string, KeyLookup>();
  return async (request, env) => {
    const cfg = { teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD };
    if (!lookups.has(cfg.teamDomain)) lookups.set(cfg.teamDomain, keysFor(cfg));
    const email = await accessEmail(request.headers.get('Cf-Access-Jwt-Assertion'), cfg, lookups.get(cfg.teamDomain)!, deps.now());
    return email ? userFor(env.DB, email, deps.now()) : null;
  };
}
