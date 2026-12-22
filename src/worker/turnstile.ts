// Cloudflare Turnstile (#270, ADR 0020): whether the ask form was sent by a person. Free; the widget on the
// page hands a token to the form, and the Worker checks it with Turnstile's siteverify, once.

export const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Turnstile's own limit on a token's length: a longer one is refused without asking. */
export const MAX_TOKEN_LENGTH = 2048;

/** How long the check may take, as Cloudflare's own examples wait. */
const TIMEOUT_MS = 10_000;

/**
 * Whether Turnstile says the token is a person's. No `remoteip`: the visitor's address isn't sent on. Anything
 * else (no token, too long, an error, a timeout, an answer that isn't a success) is false; nothing is logged.
 */
export async function verifyTurnstile(fetchFn: typeof fetch, secret: string, token: string | null): Promise<boolean> {
  if (!token || token.length > MAX_TOKEN_LENGTH) return false;
  try {
    const res = await fetchFn(SITEVERIFY, {
      method: 'POST',
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return false;
    const answer = (await res.json()) as { success?: unknown };
    return answer.success === true;
  } catch {
    return false;
  }
}
