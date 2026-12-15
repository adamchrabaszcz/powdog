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

/** The Access application from the env, and its team's keys. */
export type AccessFor = (env: IdentityEnv) => { cfg: AccessConfig; keyFor: KeyLookup };

/**
 * The Access config and keys, with the clock and keys passed in so tests can fake them; the keys are cached
 * per isolate, one lookup per team domain, shared by every check that takes this (the token and the cookie).
 */
export function accessFor(deps: { now: () => number; keys?: (cfg: AccessConfig) => KeyLookup }): AccessFor {
  const keysFor = deps.keys ?? ((cfg: AccessConfig) => accessKeys(cfg.teamDomain, fetch, deps.now));
  const lookups = new Map<string, KeyLookup>();
  return (env) => {
    const cfg = { teamDomain: env.ACCESS_TEAM_DOMAIN, aud: env.ACCESS_AUD };
    if (!lookups.has(cfg.teamDomain)) lookups.set(cfg.teamDomain, keysFor(cfg));
    return { cfg, keyFor: lookups.get(cfg.teamDomain)! };
  };
}

/** `getUser`: who is asking, from the token Access sends with each request behind it. */
export function identity(deps: { now: () => number; access: AccessFor }): GetUser {
  return async (request, env) => {
    const { cfg, keyFor } = deps.access(env);
    const who = await accessIdentity(request.headers.get('Cf-Access-Jwt-Assertion'), cfg, keyFor, deps.now());
    if (!who) return null;
    if ('email' in who) return { user: await userFor(env.DB, who.email, deps.now()), via: 'browser' };
    const user = await userForServiceToken(env.DB, who.serviceToken);
    return user ? { user, via: 'service-token' } : null;
  };
}

/** The Access login cookie Access sets on the app's host when a person signs in. */
const ACCESS_COOKIE = 'CF_Authorization';

/** The Access login cookie's value from a `Cookie` header, as sent (a raw token); null without one. The first wins. */
export function accessCookie(cookieHeader: string | null): string | null {
  for (const pair of (cookieHeader ?? '').split(';')) {
    const at = pair.indexOf('=');
    if (at > 0 && pair.slice(0, at).trim() === ACCESS_COOKIE) return pair.slice(at + 1).trim() || null;
  }
  return null;
}

/**
 * Whether a person is signed in, for a page outside Access (the landing page, ADR 0019): the login cookie,
 * verified exactly as the token is (`accessIdentity`), and only a person's (an email) counts, never a service
 * token. No user is looked up or created. Anything that fails, the keys' fetch too, is "not signed in".
 */
export function signedIn(deps: { now: () => number; access: AccessFor }): (request: Request, env: IdentityEnv) => Promise<boolean> {
  return async (request, env) => {
    try {
      const { cfg, keyFor } = deps.access(env);
      const who = await accessIdentity(accessCookie(request.headers.get('Cookie')), cfg, keyFor, deps.now());
      return who !== null && 'email' in who;
    } catch {
      return false;
    }
  };
}
