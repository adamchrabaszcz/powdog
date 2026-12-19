import { describe, expect, it } from 'vitest';
import type { DayLiftStatus, LiftStatus } from '../lift-status.ts';
import type { Snowpack } from '../snowpack/index.ts';
import { type SpotDay, rank, scoreDay } from './index.ts';

// What's open in lift powder and piste (#252, ADR 0018), on fixed days: the same weather, the resorts' status
// changing the ranking (AGENTS.md: scoring changes come with a ranking test).

const snowpack = (over: Partial<Snowpack> = {}): Snowpack => ({
  depthCm: 60,
  newSnow24hCm: 0,
  newSnow72hCm: 0,
  newSnowQuality: null,
  surface: 'old',
  flags: { crust: false, newSnowOnCrust: false, rainOnSnow: false, windPacked: false },
  gaps: { temperature: 0, snowfall: 0, rain: 0, wind: 0, cloud: 0 },
  ...over,
});
const powder = snowpack({ newSnow24hCm: 20, newSnow72hCm: 25, newSnowQuality: 'light', surface: 'powder' });

const day = (id: string, over: Partial<Omit<SpotDay, 'spot'>> & { spot?: Partial<SpotDay['spot']> } = {}): SpotDay => ({
  date: '2026-12-14',
  weekday: 1,
  hoursSinceSnowfall: 6,
  avalancheLevel: 2,
  snowSpreadMm: 2,
  modelDepthsCm: [],
  dogWindow: { fromHour: 9, toHour: 13, windMaxKmh: 10, gustMaxKmh: 20, cloudMeanPct: 5, sunMeanPct: 95, tempMinC: -6, tempMaxC: -3 },
  ...over,
  spot: { id, name: id, lifts: true, dogs: 'leash', ground: 'grassy', pisteKm: 12, liftCount: 9, ...over.spot },
  snowpack: over.snowpack ?? powder,
  depth: over.depth ?? { cm: 60, source: null },
  daytime: { windMaxKmh: 10, gustMaxKmh: 20, cloudMeanPct: 10, sunMeanPct: 90, tempMinC: -6, tempMaxC: -3, ...over.daytime },
});

/** A resort's status: a top lift and a low lift, a high route and a low one, each open or not. */
const resort = (o: { top?: boolean; low?: boolean; high?: boolean; lowRoute?: boolean; status?: 'open' | 'closed'; openKm?: number | null; totalKm?: number | null; routes?: [number, number] } = {}): LiftStatus => {
  const lifts = [
    { name: 'Top chair', open: o.top ?? true, top: true },
    { name: 'Beginner drag', open: o.low ?? true, top: false },
  ];
  const [routesOpen, routesTotal] = o.routes ?? [Number(o.high ?? false) + Number(o.lowRoute ?? true), 2];
  return {
    at: '2026-12-14T07:12:00.000Z',
    reportAt: '2026-12-14T07:12:00.000Z',
    status: o.status ?? 'open',
    lifts: { open: lifts.filter((l) => l.open).length, total: 9, list: lifts },
    routes: {
      open: routesOpen,
      total: routesTotal,
      openKm: o.openKm === undefined ? 2.1 : o.openKm,
      totalKm: o.totalKm === undefined ? 12 : o.totalKm,
      list: [
        { name: 'Top run', open: o.high ?? false, difficulty: 'difficult', high: true },
        { name: 'Nursery', open: o.lowRoute ?? true, difficulty: 'easy', high: false },
      ],
    },
  };
};
const today = (status: LiftStatus): DayLiftStatus => ({ status, carried: false });
const carried = (status: LiftStatus): DayLiftStatus => ({ status, carried: true });

describe('lift powder with what’s open (#252)', () => {
  it('fixed case: the same snow, a top lift running above closed routes beats a resort with only its beginner lift', () => {
    // Without a status the deeper base leads.
    const deep = (open?: DayLiftStatus) => day('deep-base', { depth: { cm: 30, source: null }, ...(open && { liftStatus: open }) });
    const untracked = (open?: DayLiftStatus) => day('untracked', { depth: { cm: 20, source: null }, ...(open && { liftStatus: open }) });
    expect(rank([untracked(), deep()], 'lift').map((s) => s.spotId)).toEqual(['deep-base', 'untracked']);

    const ranked = rank([untracked(today(resort({ top: true, high: false }))), deep(today(resort({ top: false, low: true })))], 'lift');
    expect(ranked.map((s) => s.spotId)).toEqual(['untracked', 'deep-base']);
    expect(ranked[0]!.reasons).toContain('routes still closed under a running top lift: untracked');
    // Out, but a near miss: the score it would have had, and why.
    expect(ranked[1]).toMatchObject({ excluded: true, facts: 0, reasons: ['no lift to the top running', 'avalanche danger 2'] });
    expect(ranked[1]!.scoreIfAllowed).toBeGreaterThan(0);
  });

  it('adds the untracked bonus only on a day with new snow, and only while a high route is closed', () => {
    const at = (open: LiftStatus, pack: Snowpack = powder) => scoreDay(day('a', { snowpack: pack, liftStatus: today(open) }), 'lift');
    const none = scoreDay(day('a'), 'lift').score;
    expect(at(resort({ high: false })).score).toBe(none + 10);
    expect(at(resort({ high: true })).score).toBe(none); // the high route is open: tracked by now
    const dry = snowpack({ newSnow24hCm: 0, newSnow72hCm: 4 });
    expect(at(resort({ high: false }), dry).reasons.join(' · ')).not.toMatch(/untracked/);
    expect(at(resort({ high: false }), snowpack({ newSnow24hCm: 0, newSnow72hCm: 5 })).reasons.join(' · ')).toMatch(/untracked/);
  });

  it('leaves out a closed resort as having no lift to the top', () => {
    expect(scoreDay(day('a', { liftStatus: today(resort({ status: 'closed', top: false, low: false })) }), 'lift').reasons[0]).toBe('no lift to the top running');
  });

  it('fixed case: a top lift stopped by the wind rules out only its own day; the day after, often the powder day, keeps its place (#252 review)', () => {
    const stopped = resort({ top: false });
    const other = (open?: DayLiftStatus) => day('other', { depth: { cm: 10, source: null }, ...(open && { liftStatus: open }) });
    // Its own day: out, a near miss.
    expect(rank([day('windy', { liftStatus: today(stopped) }), other()], 'lift').map((s) => [s.spotId, s.excluded])).toEqual([
      ['other', false],
      ['windy', true],
    ]);
    // The next day, carried: still first, scored as without a status, the stop said in its reasons.
    const next = rank([day('windy', { liftStatus: carried(stopped) }), other()], 'lift');
    expect(next.map((s) => [s.spotId, s.excluded])).toEqual([
      ['windy', false],
      ['other', false],
    ]);
    expect(next[0]!.score).toBe(scoreDay(day('windy'), 'lift').score);
    expect(next[0]!.reasons).toContain('no lift to the top running (status of Mon 14 Dec)');
  });

  it('keeps a resort closed for the season out on carried days too, and the bonus with its day', () => {
    expect(scoreDay(day('a', { liftStatus: carried(resort({ status: 'closed', top: false, low: false })) }), 'lift')).toMatchObject({
      excluded: true,
      reasons: ['no lift to the top running (status of Mon 14 Dec)', 'avalanche danger 2'],
    });
    expect(scoreDay(day('a', { liftStatus: carried(resort({ high: false })) }), 'lift').reasons).toContain(
      'routes still closed under a running top lift: untracked (status of Mon 14 Dec)',
    );
  });

  it('without top lifts known: out only when no lift runs, and no bonus (Špindlerův Mlýn, Ramzová)', () => {
    const unknownTop = (o: Parameters<typeof resort>[0]): LiftStatus => {
      const r = resort(o);
      return { ...r, lifts: { ...r.lifts, list: r.lifts.list.map((l) => ({ ...l, top: false })) } };
    };
    const running = scoreDay(day('a', { liftStatus: today(unknownTop({ top: false, low: true, high: false })) }), 'lift');
    expect(running.excluded).toBe(false);
    expect(running.score).toBe(scoreDay(day('a'), 'lift').score);
    expect(scoreDay(day('a', { liftStatus: today(unknownTop({ top: false, low: false })) }), 'lift').reasons[0]).toBe('no lifts running');
    expect(scoreDay(day('a', { liftStatus: today(unknownTop({ status: 'closed' })) }), 'lift').reasons[0]).toBe('no lifts running');
  });

  it('scores a spot without a status exactly as before', () => {
    expect(scoreDay(day('a'), 'lift').reasons.join(' · ')).not.toMatch(/lift to the top|lifts running|untracked/);
  });
});

describe('piste with what’s open (#252)', () => {
  it('fixed case: the same weather, a resort with all its pistes open beats a bigger one with 2.1 km open', () => {
    const big = (open?: DayLiftStatus) => day('big', { spot: { pisteKm: 40 }, ...(open && { liftStatus: open }) });
    const small = (open?: DayLiftStatus) => day('small', { spot: { pisteKm: 12 }, ...(open && { liftStatus: open }) });
    expect(rank([small(), big()], 'piste').map((s) => s.spotId)).toEqual(['big', 'small']);

    const ranked = rank([big(today(resort({ openKm: 2.1, totalKm: 40 }))), small(today(resort({ openKm: 12, totalKm: 12 })))], 'piste');
    expect(ranked.map((s) => s.spotId)).toEqual(['small', 'big']);
    expect(ranked[1]!.reasons).toContain('2.1 of 40 km open, 2 of 9 lifts');
    expect(ranked.flatMap((s) => s.reasons)).not.toContain('check which pistes and lifts are open');
  });

  it('without open km: the share of routes open of the resort’s km; without either, the resort’s size', () => {
    const at = (open: LiftStatus, pisteKm?: number) => scoreDay(day('a', { spot: pisteKm === undefined ? {} : { pisteKm }, liftStatus: today(open) }), 'piste');
    expect(at(resort({ openKm: null, totalKm: null, routes: [3, 17] })).reasons).toContain('~2.1 of 12 km open (3 of 17 routes), 2 of 9 lifts');
    expect(at(resort({ openKm: null, routes: [0, 0] })).reasons).toContain('12 km of pistes, 9 lifts');
  });

  it('leaves out a closed resort, or one with no lift running, as near misses', () => {
    const closed = scoreDay(day('a', { liftStatus: today(resort({ status: 'closed', top: false, low: false })) }), 'piste');
    expect(closed).toMatchObject({ excluded: true, facts: 0, reasons: ['resort closed', 'avalanche danger 2'] });
    expect(closed.scoreIfAllowed).toBeGreaterThan(0);
    expect(scoreDay(day('a', { liftStatus: today(resort({ top: false, low: false })) }), 'piste').reasons[0]).toBe('no lifts running');
    // Carried (#252 review): no lift running at an open resort is a line, not out; a closed resort stays out.
    const stopped = scoreDay(day('a', { liftStatus: carried(resort({ top: false, low: false })) }), 'piste');
    expect(stopped.excluded).toBe(false);
    expect(stopped.reasons).toContain('no lifts running (status of Mon 14 Dec)');
    expect(scoreDay(day('a', { liftStatus: carried(resort({ status: 'closed', top: false, low: false })) }), 'piste').reasons[0]).toBe(
      'resort closed (status of Mon 14 Dec)',
    );
  });

  it('keeps the reminder to check what’s open only without a status', () => {
    expect(scoreDay(day('a'), 'piste').reasons).toContain('check which pistes and lifts are open');
    expect(scoreDay(day('a', { liftStatus: carried(resort()) }), 'piste').reasons).toContain('2.1 of 12 km open, 2 of 9 lifts (status of Mon 14 Dec)');
  });
});

describe('splitboard and dog with what’s open (#252)', () => {
  it('score the same whatever the resort’s status', () => {
    for (const mode of ['splitboard', 'dog'] as const) {
      const without = scoreDay(day('a', { hoursSinceSnowfall: 60 }), mode);
      const closed = scoreDay(day('a', { hoursSinceSnowfall: 60, liftStatus: today(resort({ status: 'closed', top: false, low: false })) }), mode);
      expect(closed, mode).toEqual(without);
    }
  });
});
