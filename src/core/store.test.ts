import { describe, expect, it } from 'vitest';
import { run } from './store.fixture.ts';
import { RUN_AHEAD_LIMIT_MS, memoryStore, runTime, withCarriedPlanAhead, withoutHistory } from './store.ts';

// The store's rules (#62, ADR 0012), on the in-memory store; src/worker/store.test.ts runs the same
// rules against the real SQL.

const NOW = Date.parse('2026-11-30T00:00:00Z');

describe('runTime', () => {
  it('gives every ISO form of one moment the same text, so runs compare correctly as text', () => {
    expect(runTime('2026-11-29T04:17:00Z', NOW)).toBe('2026-11-29T04:17:00.000Z');
    expect(runTime('2026-11-29T05:17:00+01:00', NOW)).toBe('2026-11-29T04:17:00.000Z');
    expect(runTime('2026-11-29T04:17:00.500Z', NOW) > runTime('2026-11-29T04:17:00Z', NOW)).toBe(true);
  });

  it('rejects a time without a zone, a non-date and a time ahead of the clock', () => {
    for (const bad of ['2026-11-29T04:17:00', 'Nov 29 2026', 'soon', '2026-13-45T99:00:00Z'])
      expect(() => runTime(bad, NOW)).toThrow(RangeError);
    expect(runTime(new Date(NOW + RUN_AHEAD_LIMIT_MS).toISOString(), NOW)).toBeTruthy();
    expect(() => runTime(new Date(NOW + RUN_AHEAD_LIMIT_MS + 1).toISOString(), NOW)).toThrow('ahead of the clock');
  });
});

describe('memoryStore', () => {
  it('stores a run and serves it without its history rows', async () => {
    const s = memoryStore(() => NOW);
    expect(await s.latest()).toBeNull();
    expect(await s.store(run('2026-11-29T04:17:00.000Z'))).toBe('stored');
    expect(await s.latest()).toEqual(withoutHistory(run('2026-11-29T04:17:00.000Z')));
    expect(s.history.get('2026-11-29T04:17:00.000Z')).toEqual([{ spotId: 'praded', gz: 'AAEC' }]);
  });

  it('keeps only a newer run: a replay or an older run changes nothing', async () => {
    const s = memoryStore(() => NOW);
    await s.store(run('2026-11-29T10:17:00.000Z'));
    expect(await s.store(run('2026-11-29T10:17:00.000Z', { problems: ['replayed'] }))).toBe('not-newer');
    expect(await s.store(run('2026-11-29T04:17:00.000Z'))).toBe('not-newer');
    expect((await s.latest())!.problems).toEqual([]);
    expect(await s.store(run('2026-11-29T16:17:00.000Z'))).toBe('stored');
    expect((await s.latest())!.runAt).toBe('2026-11-29T16:17:00.000Z');
  });

  it('compares the moment, not the text, and never stores a run ahead of the clock', async () => {
    const s = memoryStore(() => NOW);
    await s.store(run('2026-11-29T10:17:00Z'));
    expect(await s.store(run('2026-11-29T11:17:00+01:00'))).toBe('not-newer'); // the same moment
    expect(await s.store(run('2026-11-29T10:17:00.500Z'))).toBe('stored'); // later, though '.' < 'Z'
    await expect(s.store(run('2027-01-01T00:00:00Z'))).rejects.toThrow('ahead of the clock');
    expect((await s.latest())!.runAt).toBe('2026-11-29T10:17:00.500Z');
  });

  it('keeps the last plan ahead for runs without one, and takes a new one when it comes (#144)', async () => {
    const s = memoryStore(() => NOW);
    const morning = { at: '2026-11-29T10:17:00.000Z', windows: [] };
    await s.store(run('2026-11-29T10:17:00.000Z', { planAhead: morning }));
    await s.store(run('2026-11-29T16:17:00.000Z'));
    expect((await s.latest())!.planAhead).toEqual(morning);
    const next = { at: '2026-11-29T22:17:00.000Z', windows: [] };
    await s.store(run('2026-11-29T22:17:00.000Z', { planAhead: next }));
    expect((await s.latest())!.planAhead).toEqual(next);
  });
});

describe('withCarriedPlanAhead', () => {
  const latest = (over = {}) => withoutHistory(run('2026-11-29T16:17:00.000Z', over));
  const p = { at: '2026-11-29T10:17:00.000Z', windows: [] };

  it('carries the previous one, keeps its own, and adds none when neither has one', () => {
    expect(withCarriedPlanAhead(latest(), latest({ planAhead: p })).planAhead).toEqual(p);
    const own = { ...p, at: '2026-11-29T16:17:00.000Z' };
    expect(withCarriedPlanAhead(latest({ planAhead: own }), latest({ planAhead: p })).planAhead).toEqual(own);
    expect(withCarriedPlanAhead(latest(), latest())).not.toHaveProperty('planAhead');
    expect(withCarriedPlanAhead(latest(), null)).not.toHaveProperty('planAhead');
  });

  it('carries its runs per day with the rest, for the storms (#196)', () => {
    const withRuns = { ...p, runs: { praded: { '2026-12-03': [0, 4, 9] } } };
    expect(withCarriedPlanAhead(latest(), latest({ planAhead: withRuns })).planAhead!.runs).toEqual(withRuns.runs);
  });
});
