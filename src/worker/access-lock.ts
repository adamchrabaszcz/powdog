// A lock in D1 (#270, ADR 0020): one accept at a time, so two never interleave the Access group's read-add-write
// and lose an email. A row in `access_lock` while it's held, released by its holder's own token; a row past its
// expiry is from a run that crashed, and is taken over.

/** How long a lock holds before it counts as a crash's, how long to wait for one, how often to try. Tuned here. */
export interface LockSettings {
  expiresMs: number;
  waitMs: number;
  retryMs: number;
}

export const DEFAULT_LOCK: LockSettings = { expiresMs: 30_000, waitMs: 10_000, retryMs: 250 };

/** The clock, for the expiry, and the wait between tries: passed in so tests can fake them. */
export interface LockDeps {
  now: () => number;
  sleep: (ms: number) => Promise<void>;
}

// A new row, or one past its expiry taken over in the same statement: `changes` says whether it's ours.
const TAKE =
  'INSERT INTO access_lock (name, token, taken_at) VALUES (?1, ?2, ?3) ON CONFLICT (name) DO UPDATE SET token = ?2, taken_at = ?3 WHERE access_lock.taken_at < ?4';
// Only our own: a lock that expired and was taken over stays its new holder's.
const RELEASE = 'DELETE FROM access_lock WHERE name = ?1 AND token = ?2';

const iso = (ms: number) => new Date(ms).toISOString();

/** Takes the lock `name`, trying every `retryMs` for up to `waitMs`; its token, or null when it stayed held. */
export async function takeLock(db: D1Database, name: string, deps: LockDeps, s: LockSettings = DEFAULT_LOCK): Promise<string | null> {
  const token = crypto.randomUUID();
  for (let waited = 0; ; waited += s.retryMs) {
    const t = deps.now();
    const res = await db.prepare(TAKE).bind(name, token, iso(t), iso(t - s.expiresMs)).run();
    if ((res.meta.changes ?? 0) > 0) return token;
    if (waited + s.retryMs > s.waitMs) return null;
    await deps.sleep(s.retryMs);
  }
}

/** Releases the lock if it's still ours. */
export async function releaseLock(db: D1Database, name: string, token: string): Promise<void> {
  await db.prepare(RELEASE).bind(name, token).run();
}

/**
 * Runs `fn` holding the lock, released afterwards whatever happens; `{ locked: false }` when it couldn't be taken
 * in time, `fn` not run. An error from `fn` is thrown on, after the release.
 */
export async function withLock<T>(db: D1Database, name: string, fn: () => Promise<T>, deps: LockDeps, s: LockSettings = DEFAULT_LOCK): Promise<{ locked: true; value: T } | { locked: false }> {
  const token = await takeLock(db, name, deps, s);
  if (!token) return { locked: false };
  try {
    return { locked: true, value: await fn() };
  } finally {
    await releaseLock(db, name, token);
  }
}
