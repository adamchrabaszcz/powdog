import { describe, expect, it } from 'vitest';
import { run } from './store.fixture.ts';
import { memoryStore, withoutHistory } from './store.ts';

// The store's rules (#62, ADR 0012), on the in-memory store; src/worker/store.test.ts runs the same
// rules against the real SQL.

describe('memoryStore', () => {
  it('stores a run and serves it without its history rows', async () => {
    const s = memoryStore();
    expect(await s.latest()).toBeNull();
    expect(await s.store(run('2026-11-29T04:17:00Z'))).toBe('stored');
    expect(await s.latest()).toEqual(withoutHistory(run('2026-11-29T04:17:00Z')));
    expect(s.history.get('2026-11-29T04:17:00Z')).toEqual([{ spotId: 'praded', gz: 'AAEC' }]);
  });

  it('keeps only a newer run: a replay or an older run changes nothing', async () => {
    const s = memoryStore();
    await s.store(run('2026-11-29T10:17:00Z'));
    expect(await s.store(run('2026-11-29T10:17:00Z', { problems: ['replayed'] }))).toBe('not-newer');
    expect(await s.store(run('2026-11-29T04:17:00Z'))).toBe('not-newer');
    expect((await s.latest())!.problems).toEqual([]);
    expect(await s.store(run('2026-11-29T16:17:00Z'))).toBe('stored');
    expect((await s.latest())!.runAt).toBe('2026-11-29T16:17:00Z');
  });
});
