// The Access group of accepted people (#270, ADR 0020): accepting a request adds its email to the group the
// app's Access policy includes, through Cloudflare's API. Only accepted people reach the sign-in, so only they
// take one of the free plan's seats. The token's permission: "Access: Organizations, Identity Providers, and
// Groups Write", the narrowest there is.

export const CLOUDFLARE_API = 'https://api.cloudflare.com/client/v4';

export interface AccessGroupConfig {
  accountId: string;
  groupId: string;
  token: string;
}

/** A rule in a group's include, exclude or require: kept as Cloudflare sent it. */
type Rule = Record<string, unknown>;

interface Group {
  name: string;
  include: Rule[];
  exclude?: Rule[];
  require?: Rule[];
}

const emailOf = (rule: Rule) => {
  const e = rule['email'];
  return e && typeof e === 'object' && typeof (e as { email?: unknown }).email === 'string' ? (e as { email: string }).email.toLowerCase() : null;
};

/** Cloudflare's answer's result, or an error naming only the step and the status: never the token or an email. */
async function resultOf(res: Response, step: string): Promise<unknown> {
  const body = (await res.json().catch(() => null)) as { success?: unknown; result?: unknown } | null;
  if (!res.ok || !body || body.success !== true) throw new Error(`Access group ${step}: HTTP ${res.status}`);
  return body.result;
}

/**
 * Adds a normalised email to the group: reads it, then writes it back with its name and rules kept and
 * `{email: {email}}` added to its include. Already in it: nothing written. Throws when either call fails.
 */
export async function addToAccessGroup(fetchFn: typeof fetch, cfg: AccessGroupConfig, email: string): Promise<void> {
  const url = `${CLOUDFLARE_API}/accounts/${encodeURIComponent(cfg.accountId)}/access/groups/${encodeURIComponent(cfg.groupId)}`;
  const auth = { authorization: `Bearer ${cfg.token}` };
  const group = (await resultOf(await fetchFn(url, { headers: auth }), 'read')) as Group | null;
  if (!group || typeof group.name !== 'string' || !Array.isArray(group.include)) throw new Error('Access group read: unexpected answer');
  if (group.include.some((r) => emailOf(r) === email)) return;
  const body = {
    name: group.name,
    include: [...group.include, { email: { email } }],
    exclude: group.exclude ?? [],
    require: group.require ?? [],
  };
  await resultOf(await fetchFn(url, { method: 'PUT', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) }), 'update');
}
