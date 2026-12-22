import { describe, expect, it } from 'vitest';
import { DEFAULT_LOCK, releaseLock, takeLock, withLock } from './access-lock.ts';
import { fakeD1 } from './fake-cloudflare.ts';

// The accept lock in D1 (#270, ADR 0020): the real migration SQL on Node's SQLite, a fake clock and no real waits.

const NOW = Date.parse('2026-12-22T12:00:00Z');

/** A clock at `at`, and a sleep that only counts the waits. */
const deps = (at = NOW) => {
  const waits: number[] = [];
  return { now: () => at, sleep: async (ms: number) => void waits.push(ms), waits };
};

describe('the accept lock', () => {
  it('is taken once; a second taker waits every retryMs up to waitMs, then gives up', async () => {
    const { d1 } = fakeD1();
    const first = deps();
    expect(await takeLock(d1, 'lock', first)).toMatch(/^[0-9a-f-]{36}$/);
    const second = deps();
    expect(await takeLock(d1, 'lock', second)).toBeNull();
    expect(DEFAULT_LOCK).toEqual({ expiresMs: 30_000, waitMs: 10_000, retryMs: 250 });
    expect(second.waits).toHaveLength(40);
    expect(second.waits.every((ms) => ms === 250)).toBe(true);
  });

  it('is free again once released, and a waiting taker gets it', async () => {
    const { d1 } = fakeD1();
    const token = (await takeLock(d1, 'lock', deps()))!;
    let tries = 0;
    const waiter = { now: () => NOW, sleep: async () => void (++tries === 3 && (await releaseLock(d1, 'lock', token))) };
    expect(await takeLock(d1, 'lock', waiter)).not.toBeNull();
    expect(tries).toBe(3);
  });

  it('takes over a lock past its expiry (a crashed run), not one just inside it', async () => {
    const { d1 } = fakeD1();
    await takeLock(d1, 'lock', deps(NOW - DEFAULT_LOCK.expiresMs));
    expect(await takeLock(d1, 'lock', deps(), { ...DEFAULT_LOCK, waitMs: 0 })).toBeNull();
    expect(await takeLock(d1, 'lock', deps(NOW + 1))).not.toBeNull();
  });

  it('releases only its own: an expired lock taken over stays its new holder’s', async () => {
    const { d1, sqlite } = fakeD1();
    const old = (await takeLock(d1, 'lock', deps(NOW - 60_000)))!;
    const fresh = (await takeLock(d1, 'lock', deps()))!;
    await releaseLock(d1, 'lock', old);
    expect(sqlite.prepare('SELECT token FROM access_lock').all()).toEqual([{ token: fresh }]);
    await releaseLock(d1, 'lock', fresh);
    expect(sqlite.prepare('SELECT token FROM access_lock').all()).toEqual([]);
  });

  it('runs a function holding it and releases it after, an error too; held, the function doesn’t run', async () => {
    const { d1, sqlite } = fakeD1();
    expect(await withLock(d1, 'lock', async () => 7, deps())).toEqual({ locked: true, value: 7 });
    await expect(withLock(d1, 'lock', async () => Promise.reject(new Error('boom')), deps())).rejects.toThrow('boom');
    expect(sqlite.prepare('SELECT * FROM access_lock').all()).toEqual([]);
    await takeLock(d1, 'lock', deps());
    let ran = false;
    expect(await withLock(d1, 'lock', async () => (ran = true), deps(), { ...DEFAULT_LOCK, waitMs: 0 })).toEqual({ locked: false });
    expect(ran).toBe(false);
  });
});
