import { describe, expect, it } from 'vitest';
import { run } from '../core/store.fixture.ts';
import { withoutHistory } from '../core/store.ts';
import { fakeD1, fakeKV } from './fake-cloudflare.ts';
import { LATEST_KEY, cloudflareStore } from './store.ts';

// The store's rules (#62, ADR 0012) on the real migration SQL, in Node's built-in SQLite.

const NOW = Date.parse('2026-11-30T00:00:00Z');

const setup = (kvOpts = {}) => {
  const { d1, sqlite } = fakeD1();
  const kv = fakeKV(kvOpts);
  const count = (table: string) => (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { store: cloudflareStore(d1, kv, () => NOW), kv, sqlite, count };
};

describe('cloudflareStore', () => {
  it('stores a run, its history rows in D1 and the run without them in KV', async () => {
    const { store, kv, sqlite, count } = setup();
    expect(await store.latest()).toBeNull();
    expect(await store.store(run('2026-11-29T04:17:00.000Z'))).toBe('stored');
    expect(count('runs')).toBe(1);
    const row = sqlite.prepare('SELECT spot_id, data FROM forecast_history').get() as { spot_id: string; data: Uint8Array };
    expect([row.spot_id, [...row.data]]).toEqual(['praded', [0, 1, 2]]); // 'AAEC' decoded
    expect(JSON.parse(kv.data.get(LATEST_KEY)!)).toEqual(withoutHistory(run('2026-11-29T04:17:00.000Z')));
    expect(await store.latest()).toEqual(withoutHistory(run('2026-11-29T04:17:00.000Z')));
  });

  it('keeps only a newer run: an older run writes nothing anywhere', async () => {
    const { store, kv, count } = setup();
    await store.store(run('2026-11-29T10:17:00.000Z'));
    expect(await store.store(run('2026-11-29T04:17:00.000Z', { problems: ['old'] }))).toBe('not-newer');
    expect([count('runs'), count('forecast_history')]).toEqual([1, 1]);
    expect(JSON.parse(kv.data.get(LATEST_KEY)!).runAt).toBe('2026-11-29T10:17:00.000Z');
    expect(await store.store(run('2026-11-29T16:17:00.000Z'))).toBe('stored');
    expect([count('runs'), count('forecast_history')]).toEqual([2, 2]);
  });

  it('adds no rows for a replay of the latest run, and its KV copy stays what it was', async () => {
    const { store, kv, count } = setup();
    await store.store(run('2026-11-29T10:17:00.000Z'));
    const before = kv.data.get(LATEST_KEY);
    expect(await store.store(run('2026-11-29T10:17:00.000Z', { problems: ['replayed'] }))).toBe('not-newer');
    expect([count('runs'), count('forecast_history')]).toEqual([1, 1]);
    expect(kv.data.get(LATEST_KEY)).toBe(before);
  });

  it('heals a failed KV write when the same run is sent again', async () => {
    const { store, kv, count } = setup({ failPuts: 1 });
    await expect(store.store(run('2026-11-29T10:17:00.000Z'))).rejects.toThrow('KV put failed'); // the ingest fails loudly
    expect(count('runs')).toBe(1); // D1 has it
    expect(kv.data.has(LATEST_KEY)).toBe(false);
    expect(await store.store(run('2026-11-29T10:17:00.000Z'))).toBe('not-newer'); // no new rows…
    expect(count('forecast_history')).toBe(1);
    expect(JSON.parse(kv.data.get(LATEST_KEY)!).runAt).toBe('2026-11-29T10:17:00.000Z'); // …but KV caught up
  });

  it('compares the moment, not the text, and writes nothing for a run ahead of the clock', async () => {
    const { store, kv, count } = setup();
    await store.store(run('2026-11-29T10:17:00Z'));
    expect(await store.store(run('2026-11-29T11:17:00+01:00'))).toBe('not-newer'); // the same moment
    expect(await store.store(run('2026-11-29T10:17:00.500Z'))).toBe('stored'); // later, though '.' < 'Z'
    await expect(store.store(run('2027-01-01T00:00:00Z'))).rejects.toThrow('ahead of the clock');
    await expect(store.store(run('soon'))).rejects.toThrow('not an ISO time');
    expect([count('runs'), count('forecast_history')]).toEqual([2, 2]);
    expect(JSON.parse(kv.data.get(LATEST_KEY)!).runAt).toBe('2026-11-29T10:17:00.500Z');
  });

  it('stores a run and its rows together or not at all', async () => {
    const { store, count } = setup();
    const broken = run('2026-11-29T10:17:00.000Z', { history: [{ spotId: 'praded', gz: 'AAEC' }, { spotId: null as unknown as string, gz: 'AAEC' }] });
    await expect(store.store(broken)).rejects.toThrow(); // spot_id NOT NULL
    expect([count('runs'), count('forecast_history')]).toEqual([0, 0]);
  });

  it('keeps the last plan ahead in KV for runs without one (#144)', async () => {
    const { store, kv } = setup();
    const morning = { at: '2026-11-29T10:17:00.000Z', windows: [] };
    await store.store(run('2026-11-29T10:17:00.000Z', { planAhead: morning }));
    await store.store(run('2026-11-29T16:17:00.000Z'));
    expect(JSON.parse(kv.data.get(LATEST_KEY)!)).toMatchObject({ runAt: '2026-11-29T16:17:00.000Z', planAhead: morning });
    expect((await store.latest())!.planAhead).toEqual(morning);
  });
});
