// Who is asking (#64, ADR 0009, 0010): Cloudflare Access signs in the user and sends a signed token
// (JWT) with each request; the Worker checks it itself, so a request that skipped Access gets nothing.
// Web Crypto only, no library.

export interface AccessConfig {
  /** The Access team domain, e.g. "example.cloudflareaccess.com". */
  teamDomain: string;
  /** The Access application's audience tag. */
  aud: string;
}

/** Finds the public key Access signed with, by its key id; null when there is none. */
export type KeyLookup = (kid: string) => Promise<CryptoKey | null>;

const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

const fromBase64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = (s: string): unknown => JSON.parse(new TextDecoder().decode(fromBase64url(s)));

/** How often an unknown key id may fetch the keys again: a made-up one in a junk request can't make it every time. */
export const KEY_REFETCH_MS = 60_000;

/**
 * The team's signing keys (`/cdn-cgi/access/certs`), kept for the isolate's life and fetched again for
 * a key id it hasn't seen, since Access rotates them; at most once per `KEY_REFETCH_MS`.
 */
export function accessKeys(teamDomain: string, fetchFn: typeof fetch = fetch, now = () => Date.now()): KeyLookup {
  let keys = new Map<string, CryptoKey>();
  let loadedAt = -Infinity;
  const load = async () => {
    loadedAt = now();
    const res = await fetchFn(`https://${teamDomain}/cdn-cgi/access/certs`);
    if (!res.ok) throw new Error(`Access keys: HTTP ${res.status}`);
    const { keys: jwks } = (await res.json()) as { keys: (JsonWebKey & { kid: string })[] };
    keys = new Map(await Promise.all(jwks.map(async (k) => [k.kid, await crypto.subtle.importKey('jwk', k, RS256, false, ['verify'])] as const)));
  };
  return async (kid) => {
    if (!keys.has(kid) && now() - loadedAt >= KEY_REFETCH_MS) await load();
    return keys.get(kid) ?? null;
  };
}

/**
 * Who a verified Access token is for: a person signed in through the browser (their email), or a
 * service token such as the menu bar's (#25), which carries no email, only its Client ID.
 */
export type AccessIdentity = { email: string } | { serviceToken: string };

/**
 * The identity in a verified Access token; null for anything else: no token, a broken one, another
 * signing method, a bad signature, another application or issuer, or an expired token.
 */
export async function accessIdentity(token: string | null, cfg: AccessConfig, keyFor: KeyLookup, now: number): Promise<AccessIdentity | null> {
  const parts = token?.split('.');
  if (!parts || parts.length !== 3) return null;
  const [head, body, sig] = parts as [string, string, string];
  try {
    const header = json(head) as { alg?: unknown; kid?: unknown };
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;
    const key = await keyFor(header.kid);
    if (!key) return null;
    const signed = new TextEncoder().encode(`${head}.${body}`);
    if (!(await crypto.subtle.verify(RS256, key, fromBase64url(sig), signed))) return null;
    const claims = json(body) as { aud?: unknown; iss?: unknown; exp?: unknown; nbf?: unknown; email?: unknown; common_name?: unknown };
    const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const seconds = now / 1000;
    if (!auds.includes(cfg.aud) || claims.iss !== `https://${cfg.teamDomain}`) return null;
    if (typeof claims.exp !== 'number' || claims.exp <= seconds) return null;
    if (typeof claims.nbf === 'number' && claims.nbf > seconds) return null;
    if (typeof claims.email === 'string' && claims.email.includes('@')) return { email: claims.email.toLowerCase() };
    if (typeof claims.common_name === 'string' && claims.common_name !== '') return { serviceToken: claims.common_name };
    return null;
  } catch {
    return null; // not base64 or not JSON: not a token Access made
  }
}
