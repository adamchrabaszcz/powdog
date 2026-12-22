// Asking for access (#270, ADR 0020): an email's shape and what the public form answers, decided from facts
// the Worker looks up. Plain TypeScript, no I/O: the Worker reads D1 and Turnstile, this only decides.

/** The free Zero Trust plan's seats: everyone who can sign in takes one (ADR 0020). */
export const SEATS = 50;

/** An email's longest form (RFC 5321's path limit, less its brackets). */
export const MAX_EMAIL_LENGTH = 254;

/** A request waiting for the admin, as stored and as the admin's page lists it. */
export interface AccessRequest {
  id: string;
  email: string;
  /** ISO UTC. */
  createdAt: string;
}

/** How many requests the form takes: in total per hour, and waiting for the admin at once. Tuned here. */
export interface AskLimits {
  maxPerHour: number;
  maxWaiting: number;
}

export const DEFAULT_ASK_LIMITS: AskLimits = { maxPerHour: 10, maxWaiting: 50 };

/**
 * An email as typed, trimmed and lowercased, or null when it isn't one: one @, something before it, a domain
 * with a dot (not at either end), no spaces, at most `MAX_EMAIL_LENGTH` characters. A shape check only: whether
 * it receives mail is Access's one-time code's business.
 */
export function normaliseEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  if (!email || email.length > MAX_EMAIL_LENGTH || /\s/.test(email)) return null;
  const parts = email.split('@');
  if (parts.length !== 2) return null;
  const [local, domain] = parts as [string, string];
  if (!local || !domain.includes('.') || domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return null;
  return email;
}

/** The admin's decision on a request, as their page sends it. */
export interface RequestDecision {
  id: string;
  decision: 'accept' | 'decline';
}

/** A request id is a UUID; anything much longer isn't one of ours. */
const MAX_ID_LENGTH = 64;

/** `{id, decision}` checked strictly, or null: nothing else is read from the body. */
export function parseDecision(body: unknown): RequestDecision | null {
  if (!body || typeof body !== 'object') return null;
  const { id, decision } = body as Record<string, unknown>;
  if (typeof id !== 'string' || !id || id.length > MAX_ID_LENGTH) return null;
  if (decision !== 'accept' && decision !== 'decline') return null;
  return { id, decision };
}

/** What the form answers: each a fixed line on the ask page, never a value from the request. */
export type AskOutcome = 'bad-email' | 'not-human' | 'busy' | 'thanks';

/** What the Worker found out about one request, in the order it checks. */
export interface AskFacts {
  /** Turnstile said it's a person. */
  human: boolean;
  /** The email passed `normaliseEmail`. */
  emailOk: boolean;
  /** Already waiting, already a user, or the admin. */
  known: boolean;
  /** Requests made in the last hour, still stored. */
  lastHour: number;
  /** Requests waiting for the admin. */
  waiting: number;
}

/**
 * The answer, and whether to store the request and tell the admin. The limits come before "known": while
 * they're full everyone hears "busy", so the answer never says whether an email is known (ADR 0020). Otherwise
 * a new, waiting or known email all hear "thanks", and only a new one is stored.
 */
export function decideAsk(f: AskFacts, limits: AskLimits = DEFAULT_ASK_LIMITS): { outcome: AskOutcome; store: boolean } {
  if (!f.human) return { outcome: 'not-human', store: false };
  if (!f.emailOk) return { outcome: 'bad-email', store: false };
  if (f.lastHour >= limits.maxPerHour || f.waiting >= limits.maxWaiting) return { outcome: 'busy', store: false };
  return { outcome: 'thanks', store: !f.known };
}
