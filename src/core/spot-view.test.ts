import { describe, expect, it } from 'vitest';
import type { Ranking, Score } from './scoring/index.ts';
import { latestView } from './serve.ts';
import { spotView } from './spot-view.ts';
import type { Spot } from './spots.ts';
import type { LatestRun } from './store.ts';

// One spot's page (#230): that spot's scores in every mode and day of the run, excluded ones too, and the
// tables for that spot only. Places are made up.

const RUN_AT = '2026-11-29T04:17:00.000Z';
const NOW = Date.parse(RUN_AT) + 3_600_000;
const [D1, D2] = ['2026-11-29', '2026-11-30'];

const score = (spotId: string, mode: Score['mode'], date: string, value: number, over: Partial<Score> = {}): Score => ({
  spotId,
  date,
  mode,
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
const windy = { excluded: true, score: 0, scoreIfAllowed: 74, failedRules: 1, reasons: ['gusts 60 km/h: lifts may close', 'avalanche level not available: check the bulletin before going'] };

const f = { cloudPct: 20, sunFrom: 9, sunTo: 13, windKmh: 10, gustKmh: 20, tempMinC: -5, tempMaxC: -1, snowingCm: 0, rainMm: 0, snow: {} };
const reading = { level: 2 as const, from: '2026-11-28T16:00:00+00:00', until: '2026-11-29T16:00:00+00:00' };
const note = { source: 'chmi', stationId: 'x', name: 'Hut', elevM: 1300, depthCm: 41, at: '2026-11-27T06:00:00.000Z', role: 'anchor', anchored: true } as const;

// "hill" on D1: below the top three in lift (60), best in dog (66), out in piste though it could have had 74, out
// in splitboard for a fact (no score it could have had). On D2 lift and dog tie; splitboard and piste have no score for it.
const run: LatestRun = {
  runAt: RUN_AT,
  ranking: {
    lift: { [D1]: [score('a', 'lift', D1, 90), score('b', 'lift', D1, 85), score('c', 'lift', D1, 80), score('hill', 'lift', D1, 60)], [D2]: [score('hill', 'lift', D2, 40)] },
    splitboard: { [D1]: [score('a', 'splitboard', D1, 70), score('hill', 'splitboard', D1, 0, { excluded: true, failedRules: 1, facts: 1, reasons: ['closed in winter'] })] },
    dog: { [D1]: [score('hill', 'dog', D1, 66)], [D2]: [score('a', 'dog', D2, 50), score('hill', 'dog', D2, 40)] },
    piste: { [D1]: [score('a', 'piste', D1, 50), score('hill', 'piste', D1, 0, windy)] },
  } as Ranking,
  spotNames: { a: 'A', b: 'B', c: 'C', hill: 'Hill' },
  problems: [],
  facts: { hill: { [D1]: f }, a: { [D1]: f } },
  avalanche: { hill: { [D1]: reading }, a: { [D1]: reading } },
  stations: { hill: { top: note }, a: { top: note } },
};
const spot = (id: string, lat: number, lon: number, range = 'Range') => ({ id, name: id.toUpperCase(), range, lat, lon, exposure: ['N', 'SE'] }) as Spot;
const spots = [spot('a', 50.1, 15.1), spot('b', 50.2, 15), spot('c', 50.3, 15), spot('hill', 47, 11, 'Far Range')];
const hill = spots[3]!;

describe('spotView (#230)', () => {
  it('has the spot’s score in every mode the run scored it, on every date, best first, excluded ones kept after the rest', () => {
    const v = spotView(run, hill, { now: NOW, home: null, spots });
    expect(v.spot).toEqual({ id: 'hill', name: 'HILL', range: 'Far Range', exposure: ['N', 'SE'] });
    expect(v.days.map((d) => [d.date, d.scores.map((s) => s.mode)])).toEqual([
      // By score, then the modes it's out of by the score they could have had (74 after 60), none last.
      [D1, ['dog', 'lift', 'piste', 'splitboard']],
      // A tie keeps the modes' order; a mode with no score that day isn't listed.
      [D2, ['lift', 'dog']],
    ]);
    // Ranked 4th in lift, so no top pick, still here.
    expect(v.days[0]!.scores[1]).toMatchObject({ spotId: 'hill', score: 60 });
    expect(v.days[0]!.scores[2]).toMatchObject({ excluded: true, scoreIfAllowed: 74, failedRules: 1 });
  });

  it('puts piste first on a day it scores best', () => {
    const pisteDay = { ...run, ranking: { ...run.ranking, piste: { [D1]: [score('hill', 'piste', D1, 80)] } } as Ranking };
    expect(spotView(pisteDay, hill, { now: NOW, home: null, spots }).days[0]!.scores.map((s) => s.mode)).toEqual(['piste', 'dog', 'lift', 'splitboard']);
  });

  it('applies the user’s drive from their home base, as latestView does', () => {
    const v = spotView(run, hill, { now: NOW, home: { lat: 50, lon: 15 }, spots });
    const dog = v.days[0]!.scores.find((s) => s.mode === 'dog')!;
    expect(dog).toMatchObject({ excluded: true, scoreIfAllowed: 66 });
    expect(dog.reasons[0]).toMatch(/drive: too far for a dog day/);
    expect(v.homeBase).toBe(true);
    expect(Object.keys(v.driveHours!)).toEqual(['hill']);
    // Without a home base, no drive.
    expect(spotView(run, hill, { now: NOW, home: null, spots }).driveHours).toBeUndefined();
  });

  it('carries the tables for that spot only', () => {
    const v = spotView(run, hill, { now: NOW, home: null, spots });
    expect(v.facts).toEqual({ hill: { [D1]: f } });
    expect(v.avalanche).toEqual({ hill: { [D1]: { until: reading.until, expired: false } } });
    expect(v.stations).toEqual({ hill: { top: note } });
    expect(v.liftStatus).toEqual({});
  });

  it('takes the run’s age and the Snow card data from latestView itself', () => {
    const late = NOW + 9 * 3_600_000;
    const v = spotView(run, hill, { now: late, home: null, spots });
    const latest = latestView(run, { now: late, home: null, spots, top: 3 });
    expect(v).toMatchObject({ runAt: RUN_AT, ageHours: latest.ageHours, outOfDate: true, spotNames: run.spotNames });
    expect([v.snow, v.planAhead, v.forecastDays, v.shortRange, v.storms]).toEqual([latest.snow, latest.planAhead, latest.forecastDays, latest.shortRange, latest.storms]);
  });

  it('has no days for a catalogue spot the run didn’t score', () => {
    expect(spotView(run, spot('new', 49, 19), { now: NOW, home: null, spots }).days).toEqual([]);
  });
});
