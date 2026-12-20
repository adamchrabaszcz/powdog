import { describe, expect, it } from 'vitest';
import type { LiftStatus } from './lift-status.ts';
import type { Ranking, Score } from './scoring/index.ts';
import { latestView } from './serve.ts';
import type { Spot } from './spots.ts';
import type { LatestRun } from './store.ts';

// What the Worker serves (#64): one user's picks from the shared run, never shown as current when old
// (ADR 0012). Places are made up.

const RUN_AT = '2026-11-29T04:17:00.000Z';
const hoursAfter = (h: number) => Date.parse(RUN_AT) + h * 3_600_000;

const score = (spotId: string, value: number, over: Partial<Score> = {}): Score => ({
  spotId,
  date: '2026-11-29',
  mode: 'dog',
  score: value,
  excluded: false,
  scoreIfAllowed: null,
  failedRules: 0,
  facts: 0,
  notes: 1,
  confidence: 'high',
  confidenceWhy: null,
  avalancheLevel: 'unknown',
  reasons: ['avalanche level not available: check the bulletin before going', '95% sun 08:00–12:00'],
  ...over,
});
const banned = score('banned', 0, { excluded: true, failedRules: 1, facts: 1, reasons: ['dogs are not allowed here'] });
const run = (dog: Score[]): LatestRun => ({
  runAt: RUN_AT,
  ranking: { lift: {}, splitboard: {}, dog: { '2026-11-29': dog }, piste: {} } as Ranking,
  spotNames: { near: 'Near', far: 'Far', banned: 'Banned' },
  problems: [],
});
const spot = (id: string, lat: number, lon: number) => ({ id, lat, lon }) as Spot;
const spots = [spot('near', 50.1, 15.1), spot('far', 47, 11), spot('banned', 50, 15)];
const view = (dog: Score[], over: Partial<Parameters<typeof latestView>[1]> = {}) =>
  latestView(run(dog), { now: hoursAfter(1), home: null, spots, top: 3, ...over });

describe('latestView: the big snowfalls coming (#97)', () => {
  const ranged = [{ ...spot('near', 50.1, 15.1), range: 'Karkonosze' }, { ...spot('far', 47, 11), range: 'Alps' }];
  // 29 Nov is the run's day: 12 + 14 cm at Near, 2 cm at Far.
  const snowy = {
    ...run([score('near', 60)]),
    snow: {
      near: { '2026-11-29': { cm: 12, byModel: { ecmwf_ifs: 10 } }, '2026-11-30': { cm: 14, byModel: { ecmwf_ifs: 12 } } },
      far: { '2026-11-29': { cm: 2, byModel: {} } },
    },
  };

  it('lists the ranges a big snowfall is coming to, from the run’s snow, as the heads-up would', () => {
    const v = latestView(snowy, { now: hoursAfter(1), home: null, spots: ranged, top: 3 });
    expect(v.snow).toMatchObject([{ range: 'Karkonosze', spotId: 'near', cm: 26, from: '2026-11-29', until: '2026-11-30' }]);
  });

  it('lists none from an out-of-date run, or a run without a snowfall summary', () => {
    expect(latestView(snowy, { now: hoursAfter(9), home: null, spots: ranged, top: 3 }).snow).toEqual([]);
    expect(latestView(run([score('near', 60)]), { now: hoursAfter(1), home: null, spots: ranged, top: 3 }).snow).toEqual([]);
  });
});

describe('latestView: plan ahead (#144)', () => {
  // Read at 10:17 UTC on 28 Nov, the day before the run.
  const w = (from: string, until: string) => ({ range: 'Jeseníky', spotId: 'near', from, until, chancePct: 57, lo: 5, hi: 41, runs: 51 });
  const planAhead = { at: '2026-11-28T10:17:00.000Z', windows: [w('2026-11-28', '2026-11-29'), w('2026-12-05', '2026-12-06')] };
  const ahead = { ...run([score('near', 60)]), planAhead };
  const at = (h: number) => latestView(ahead, { now: hoursAfter(h), home: null, spots, top: 3 }).planAhead;

  it('serves the windows not yet over, with when the ensemble was read', () => {
    expect(at(1)).toEqual({ at: planAhead.at, windows: planAhead.windows });
    // From 30 Nov the first window is over.
    expect(at(24)!.windows.map((x) => x.from)).toEqual(['2026-12-05']);
  });

  it('leaves it out after 48 h rather than show it stale, and when the run has none', () => {
    // Read 18 h before the run: still there at 30 h after it, gone past 48 h.
    expect(at(30)).not.toBeNull();
    expect(at(31)).toBeNull();
    expect(latestView(run([score('near', 60)]), { now: hoursAfter(1), home: null, spots, top: 3 }).planAhead).toBeNull();
  });
});

describe('latestView: snow per day for the Snow cards’ spots (#178)', () => {
  const ranged = [{ ...spot('near', 50.1, 15.1), range: 'Karkonosze' }, { ...spot('far', 47, 11), range: 'Alps' }];
  const d = (cm: number, hi: number, chancePct: number) => ({ cm, hi, chancePct });
  const withDays = {
    ...run([score('near', 60)]),
    snow: {
      near: { '2026-11-28': { cm: 3, byModel: {} }, '2026-11-29': { cm: 12.4, byModel: { ecmwf_ifs: 10, icon_d2: 15 } }, '2026-11-30': { cm: 14, byModel: { ecmwf_ifs: 12 } } },
      far: { '2026-11-29': { cm: 2, byModel: {} } },
    },
    planAhead: {
      at: '2026-11-28T10:17:00.000Z',
      windows: [{ range: 'Alps', spotId: 'far', from: '2026-12-03', until: '2026-12-04', chancePct: 60, lo: 5, hi: 40, runs: 51 }],
      days: { near: { '2026-12-02': d(1, 6, 20) }, far: { '2026-12-03': d(12, 30, 70) }, elsewhere: { '2026-12-03': d(9, 20, 50) } },
    },
  };
  const at = (h: number) => latestView(withDays, { now: hoursAfter(h), home: null, spots: ranged, top: 3 });

  it('passes the forecast’s days from today, with the models’ low and high, for the snowfall’s and the window’s spots', () => {
    expect(at(1).forecastDays).toEqual({
      near: { '2026-11-29': { cm: 12, lo: 10, hi: 15 }, '2026-11-30': { cm: 14, lo: null, hi: null } }, // not yesterday's 28th
      far: { '2026-11-29': { cm: 2, lo: null, hi: null } },
    });
  });

  it('passes plan ahead’s days for those spots only, and none of the forecast’s from an out-of-date run', () => {
    expect(at(1).planAhead!.days).toEqual({ near: { '2026-12-02': d(1, 6, 20) }, far: { '2026-12-03': d(12, 30, 70) } });
    expect(at(9).forecastDays).toEqual({});
    expect(at(9).planAhead!.days).toEqual({ far: { '2026-12-03': d(12, 30, 70) } }); // only the window's spot: no snowfall from an old run
  });
});

describe('latestView: each Snow card’s storms (#196)', () => {
  const ranged = [{ ...spot('near', 50.1, 15.1), range: 'Karkonosze' }, { ...spot('far', 47, 11), range: 'Alps' }];
  const d = (cm: number) => ({ cm, hi: cm * 2, chancePct: 50 });
  // Near: snow on the run's day and the next, plan ahead's 1–2 Dec (read the day before) on top. Far: only plan ahead's window.
  const stormy = {
    ...run([score('near', 60)]),
    snow: {
      near: { '2026-11-28': { cm: 30, byModel: {} }, '2026-11-29': { cm: 12, byModel: { ecmwf_ifs: 10, icon_d2: 15 } }, '2026-11-30': { cm: 14, byModel: { ecmwf_ifs: 12, icon_d2: 16 } } },
    },
    planAhead: {
      at: '2026-11-28T10:17:00.000Z',
      windows: [{ range: 'Alps', spotId: 'far', from: '2026-12-03', until: '2026-12-04', chancePct: 60, lo: 5, hi: 40, runs: 51 }],
      days: { near: { '2026-12-01': d(6), '2026-12-02': d(4) }, far: { '2026-12-03': d(12), '2026-12-04': d(9) } },
      runs: { near: { '2026-12-01': [0, 6, 10], '2026-12-02': [0, 4, 8] }, far: { '2026-12-03': [5, 12, 20], '2026-12-04': [2, 9, 15] } },
    },
  };
  const at = (h: number) => latestView(stormy, { now: hoursAfter(h), home: null, spots: ranged, top: 3 });

  it('builds them from today over the strip’s spots, the forecast running into plan ahead as one storm', () => {
    expect(at(1).storms).toEqual({
      Karkonosze: [
        {
          from: '2026-11-29', // not yesterday's 28th
          until: '2026-12-02',
          forecastUntil: '2026-11-30',
          models: { ecmwf_ifs: 22, icon_d2: 31 },
          forecastCm: 26,
          plan: { from: '2026-12-01', until: '2026-12-02', lo: 0, likely: 10, hi: 18, chancePct: 0, runs: 3 },
          totalCm: 36,
          stillSnowing: false,
          spots: { forecast: 'near', plan: 'near' },
        },
      ],
      Alps: [expect.objectContaining({ from: '2026-12-03', until: '2026-12-04', totalCm: 21, spots: { plan: 'far' } })],
    });
  });

  it('keeps the runs out of the view, and the forecast’s days out of an out-of-date run’s storms', () => {
    expect(at(1).planAhead).not.toHaveProperty('runs');
    expect(Object.keys(at(9).storms!)).toEqual(['Alps']); // no snowfall from an old run, so no Karkonosze card
  });
});

describe('latestView: each named spot’s day as numbers (#176)', () => {
  const snow = { freshCm: 8, quality: null, surface: 'old' as const, crust: false, newSnowOnCrust: false, rainOnSnow: false, windPacked: false };
  const f = { cloudPct: 20, sunFrom: 9, sunTo: 13, windKmh: 10, gustKmh: 20, tempMinC: -5, tempMaxC: -1, snowingCm: 0, rainMm: 0, snow: { N: snow } };
  const withFacts = { ...run([score('near', 60), score('far', 50)]), facts: { near: { '2026-11-29': f }, far: { '2026-11-29': f }, elsewhere: { '2026-11-29': f } } };

  it('passes the facts of the spots the view names, and nothing else', () => {
    const v = latestView(withFacts, { now: hoursAfter(1), home: null, spots, top: 3 });
    expect(Object.keys(v.facts!).sort()).toEqual(['far', 'near']);
    expect(v.facts!.near!['2026-11-29']).toEqual(f);
    expect(v.driveHours).toBeUndefined(); // no home base, no drive
  });

  it('adds the user’s drive to those spots, near misses included, from their home base', () => {
    const v = latestView(withFacts, { now: hoursAfter(1), home: { lat: 50, lon: 15 }, spots, top: 3 });
    expect(Object.keys(v.driveHours!).sort()).toEqual(['far', 'near']); // far is a near miss now
    expect(v.driveHours!.near).toBeLessThan(v.driveHours!.far!);
  });

  it('is empty for a run from before it', () => {
    expect(view([score('near', 60)]).facts).toEqual({});
  });
});

describe('latestView: the user’s favourite spots (#268)', () => {
  const at = (spotId: string, date: string, mode: Score['mode'], value: number, over: Partial<Score> = {}) => score(spotId, value, { date, mode, ...over });
  const out = (spotId: string, date: string, mode: Score['mode'], could: number) => at(spotId, date, mode, 0, { excluded: true, scoreIfAllowed: could, failedRules: 1 });
  // Top 1, so a quiet spot (q) is never named by the picks, only as a favourite; n is scored nowhere.
  const favRun: LatestRun = {
    runAt: RUN_AT,
    ranking: {
      lift: { '2026-11-29': [at('z', '2026-11-29', 'lift', 80), at('a', '2026-11-29', 'lift', 70), at('q', '2026-11-29', 'lift', 40)], '2026-11-30': [at('a', '2026-11-30', 'lift', 50)] },
      splitboard: { '2026-11-29': [at('z', '2026-11-29', 'splitboard', 79), at('q', '2026-11-29', 'splitboard', 45), at('a', '2026-11-29', 'splitboard', 30)] },
      // Yesterday's (28 Nov) is left out, however good.
      dog: { '2026-11-28': [at('z', '2026-11-28', 'dog', 99), at('q', '2026-11-28', 'dog', 95)], '2026-12-01': [at('z', '2026-12-01', 'dog', 60), out('q', '2026-12-01', 'dog', 80), out('a', '2026-12-01', 'dog', 50)] },
      // A tie with lift on 30 Nov: lift first, in the modes' order.
      piste: { '2026-11-30': [at('a', '2026-11-30', 'piste', 50)], '2026-12-01': [at('z', '2026-12-01', 'piste', 60), out('q', '2026-12-01', 'piste', 55)] },
    } as Ranking,
    spotNames: { a: 'A', q: 'Q', z: 'Z', n: 'N' },
    problems: [],
    facts: { q: { '2026-11-29': { cloudPct: 20, sunFrom: 9, sunTo: 13, windKmh: 10, gustKmh: 20, tempMinC: -5, tempMaxC: -1, snowingCm: 0, rainMm: 0, snow: {} } } },
  };
  const favSpots = [spot('n', 50, 15), spot('q', 50, 15), spot('a', 50, 15), spot('z', 50, 15)];
  const fav = (favourites?: string[], h = 1) => latestView(favRun, { now: hoursAfter(h), home: null, spots: favSpots, top: 1, ...(favourites && { favourites }) });
  const summary = (v: ReturnType<typeof fav>) =>
    v.favourites!.map((f) => [f.spotId, f.days.map((d) => `${d.date} ${d.score.mode} ${d.score.excluded ? `out ${d.score.scoreIfAllowed}` : d.score.score}`)]);

  it('serves each favourite’s best mode per day from today, as a spot’s page orders them, the best upcoming first, unknown ids ignored', () => {
    expect(summary(fav(['q', 'n', 'a', 'nowhere']))).toEqual([
      ['a', ['2026-11-29 lift 70', '2026-11-30 lift 50', '2026-12-01 dog out 50']],
      // Split's 45 over lift's 40; out of both on 1 Dec, dog's 80 before piste's 55.
      ['q', ['2026-11-29 splitboard 45', '2026-12-01 dog out 80']],
      // No day scored: last, though first in the catalogue.
      ['n', []],
    ]);
  });

  it('names the favourites in the tables, so their cards draw their facts', () => {
    expect(fav().facts).not.toHaveProperty('q');
    expect(fav(['q']).facts).toHaveProperty('q');
  });

  it('is absent without favourites, or with none in the catalogue', () => {
    expect(fav()).not.toHaveProperty('favourites');
    expect(fav([])).not.toHaveProperty('favourites');
    expect(fav(['nowhere'])).not.toHaveProperty('favourites');
  });

  it('keeps an out-of-date run’s days, to be shown as such', () => {
    expect(summary(fav(['q'], 9))).toEqual([['q', ['2026-11-29 splitboard 45', '2026-12-01 dog out 80']]]);
  });
});

describe('latestView: each named spot’s station readings (#234)', () => {
  const n = { source: 'chmi', stationId: 'x', name: 'Hut', elevM: 1300, depthCm: 41, at: '2026-11-27T06:00:00.000Z', role: 'anchor', anchored: true } as const;
  const withStations = { ...run([score('near', 60), score('far', 50)]), stations: { near: { top: n }, elsewhere: { base: n } } };

  it('passes the readings of the spots the view names, and nothing else', () => {
    expect(latestView(withStations, { now: hoursAfter(1), home: null, spots, top: 3 }).stations).toEqual({ near: { top: n } });
  });

  it('is empty for a run from before it', () => {
    expect(view([score('near', 60)]).stations).toEqual({});
  });
});

describe('latestView: each named spot’s open status (#252)', () => {
  const st: LiftStatus = {
    at: '2026-11-27T07:12:00.000Z',
    reportAt: '2026-11-27T07:12:00.000Z',
    status: 'open',
    lifts: { open: 1, total: 2, list: [{ name: 'Top chair', open: true, top: true }] },
    routes: { open: 0, total: 1, openKm: null, totalKm: null, list: [{ name: 'Top run', open: false, difficulty: 'difficult' }] },
  };
  const withStatus = { ...run([score('near', 60), score('far', 50)]), liftStatus: { near: st, elsewhere: st } };

  it('passes the status of the spots the view names, and nothing else', () => {
    expect(latestView(withStatus, { now: hoursAfter(1), home: null, spots, top: 3 }).liftStatus).toEqual({ near: st });
  });

  it('is empty for a run from before it', () => {
    expect(view([score('near', 60)]).liftStatus).toEqual({});
  });
});

describe('latestView: days 1–3 from the short-range runs (#102)', () => {
  const day = { hi: 13, chancePct: 50, runs: 60 };
  const two = { chancePct: 40, runs: 60 };
  // A snowfall at "near" in run.snow makes it a Snow card's spot; "far" has runs but no card.
  const withRuns = {
    ...run([score('near', 60)]),
    snow: { near: { '2026-11-29': { cm: 20, byModel: { icon_d2: 20 } }, '2026-11-30': { cm: 10, byModel: { icon_d2: 10 } } } },
    shortRange: {
      days: { near: { '2026-11-28': day, '2026-11-29': day }, far: { '2026-11-29': day } },
      twoDays: { near: { '2026-11-29': two }, far: { '2026-11-29': two } },
    },
  } as LatestRun;

  const ranged = [{ ...spot('near', 50.1, 15.1), range: 'Karkonosze' }, { ...spot('far', 47, 11), range: 'Alps' }];
  const at = (h: number) => latestView(withRuns, { now: hoursAfter(h), home: null, spots: ranged, top: 3 });

  it('passes the Snow cards’ spots from today on, and nothing from an out-of-date run', () => {
    expect(at(1).shortRange).toEqual({ days: { near: { '2026-11-29': day } }, twoDays: { near: { '2026-11-29': two } } });
    expect(at(9).shortRange).toEqual({ days: {}, twoDays: {} });
  });
});

describe('latestView: a level never served past its bulletin (#186)', () => {
  // Made at 04:17 UTC; the bulletin ends at 05:00 UTC, so a view from 05:00 on marks it expired.
  const reading = { level: 2 as const, from: '2026-11-28T05:00:00+00:00', until: '2026-11-29T05:00:00+00:00' };
  const withLevels = { ...run([score('near', 60, { avalancheLevel: 2 })]), avalanche: { near: { '2026-11-29': reading }, elsewhere: { '2026-11-29': reading } } };

  it('carries each named spot’s bulletin end, valid when served before it', () => {
    const v = latestView(withLevels, { now: hoursAfter(0.5), home: null, spots, top: 3 });
    expect(v.avalanche).toEqual({ near: { '2026-11-29': { until: reading.until, expired: false } } });
  });

  it('marks it expired when served after it, though the run is fresh and the score unchanged', () => {
    const v = latestView(withLevels, { now: hoursAfter(1), home: null, spots, top: 3 });
    expect(v.outOfDate).toBe(false);
    expect(v.avalanche!.near!['2026-11-29']!.expired).toBe(true);
    expect(v.modes.dog[0]!.picks[0]!.avalancheLevel).toBe(2); // scores stay as computed (ADR 0012)
  });

  it('is empty for a run from before #185', () => {
    expect(view([score('near', 60)]).avalanche).toEqual({});
  });
});

describe('latestView: nearby spots under each day (#248)', () => {
  // Lift mode, where the drive changes no score. From the made-up home at 50° N 15° E, due north: the
  // glaciers about 13 h away, `edge` 5 h, `over` 5.5 h, the rest about 1 h.
  const home = { lat: 50, lon: 15 };
  const places = [
    spot('glacier-a', 56, 15),
    spot('glacier-b', 56, 15.1),
    spot('glacier-c', 56, 15.2),
    spot('over', 52.47, 15),
    spot('edge', 52.25, 15),
    spot('closed', 50.4, 15),
    spot('close', 50.5, 15),
    spot('close-b', 50.5, 15.1),
  ];
  const lift = (id: string, value: number, over: Partial<Score> = {}) => score(id, value, { mode: 'lift', ...over });
  const closed = lift('closed', 0, { excluded: true, scoreIfAllowed: 79, failedRules: 1, reasons: ['gusts 60 km/h: lifts may close'] });
  const f = { cloudPct: 20, sunFrom: 9, sunTo: 13, windKmh: 10, gustKmh: 20, tempMinC: -5, tempMaxC: -1, snowingCm: 0, rainMm: 0, snow: {} };
  const reading = { level: 3 as const, from: '2026-11-28T16:00:00+00:00', until: '2026-11-29T16:00:00+00:00' };
  const liftRun = (scores: Score[]): LatestRun => ({
    ...run([]),
    ranking: { lift: { '2026-11-29': scores }, splitboard: {}, dog: {}, piste: {} } as Ranking,
    facts: Object.fromEntries(places.map((p) => [p.id, { '2026-11-29': f }])),
    avalanche: { close: { '2026-11-29': reading } },
  });
  const far = [lift('glacier-a', 90), lift('glacier-b', 88), lift('glacier-c', 86), lift('over', 80), closed, lift('edge', 70), lift('close', 60), lift('close-b', 55)];
  const at = (scores: Score[], h: typeof home | null = home) => latestView(liftRun(scores), { now: hoursAfter(1), home: h, spots: places, top: 3 });

  it('lists the best spots within 5 h that aren’t top picks or out, in ranking order: 5 h in, 5.5 h out', () => {
    const [day] = at(far).modes.lift;
    expect(day!.picks.map((s) => s.spotId)).toEqual(['glacier-a', 'glacier-b', 'glacier-c']);
    expect(day!.nearby!.map((s) => s.spotId)).toEqual(['edge', 'close', 'close-b']);
    // Scores, the top picks and the best one stay as they were.
    expect(day!.best).toBe('glacier-a');
    expect(day!.nearby![0]!.score).toBe(70);
  });

  it('names the nearby spots in the view: their facts, drive and bulletin, so a row opens with its safety notes', () => {
    const v = at(far);
    expect(Object.keys(v.facts!)).toEqual(expect.arrayContaining(['edge', 'close', 'close-b']));
    expect(v.driveHours).toMatchObject({ edge: 5, close: 1 });
    expect(v.avalanche!.close!['2026-11-29']).toMatchObject({ until: reading.until });
    // A spot no list names stays out.
    expect(v.facts).not.toHaveProperty('over');
  });

  it('leaves the key out without a home base, and when every top pick is within the limit', () => {
    expect(at(far, null).modes.lift[0]).not.toHaveProperty('nearby');
    const near = [lift('edge', 90), lift('close', 80), lift('close-b', 70), lift('closed', 60)];
    expect(at(near).modes.lift[0]).not.toHaveProperty('nearby');
  });

  it('still lists them from an out-of-date run, which names no best', () => {
    const [day] = latestView(liftRun(far), { now: hoursAfter(9), home, spots: places, top: 3 }).modes.lift;
    expect(day!.best).toBeNull();
    expect(day!.nearby!.map((s) => s.spotId)).toEqual(['edge', 'close', 'close-b']);
  });
});

describe('latestView', () => {
  it('passes the model coverage on, apart from the problems, and an empty list for runs before it (#98)', () => {
    expect(view([score('near', 60)]).coverage).toEqual([]);
    const coverage = [{ spotId: 'far', model: 'icon_d2' as const, kind: 'area' as const }];
    const v = latestView({ ...run([score('near', 60)]), coverage }, { now: hoursAfter(1), home: null, spots, top: 3 });
    expect(v.coverage).toEqual(coverage);
    expect(v.problems).toEqual([]);
  });

  it('serves a fresh run: the top spots, the best one named, and how old the run is', () => {
    const v = view([score('far', 80), score('near', 60), banned]);
    expect(v).toMatchObject({ runAt: RUN_AT, ageHours: 1, outOfDate: false, homeBase: false });
    const [day] = v.modes.dog;
    expect(day!.picks.map((s) => s.spotId)).toEqual(['far', 'near']);
    expect(day!.best).toBe('far');
    expect(day!.nearMisses).toEqual([]); // a fact never fills the list
    expect(v.modes.lift).toEqual([]);
  });

  it('applies the user’s drive limit from their home base, re-ranked, the dropped spot kept as a near miss', () => {
    const v = view([score('far', 80), score('near', 60)], { home: { lat: 50, lon: 15 } });
    const [day] = v.modes.dog;
    expect(v.homeBase).toBe(true);
    expect(day!.picks.map((s) => s.spotId)).toEqual(['near']);
    expect(day!.best).toBe('near');
    expect(day!.nearMisses.map((s) => [s.spotId, s.scoreIfAllowed, s.reasons[0]])).toEqual([['far', 80, expect.stringMatching(/drive: too far/)]]);
  });

  it('never shows an out-of-date run as current: same picks, its age, and no best pick', () => {
    expect(view([score('near', 60)], { now: hoursAfter(8) }).outOfDate).toBe(false);
    expect(view([score('near', 60)], { now: hoursAfter(8 + 2 / 60) })).toMatchObject({ ageHours: 8, outOfDate: true });
    const v = view([score('near', 60)], { now: hoursAfter(8.1) });
    expect(v).toMatchObject({ ageHours: 8.1, outOfDate: true });
    expect(v.modes.dog[0]).toMatchObject({ best: null, picks: [expect.objectContaining({ spotId: 'near' })] });
  });

  it('names no best pick when nothing is worth going for', () => {
    expect(view([banned]).modes.dog[0]!.best).toBeNull();
  });
});
