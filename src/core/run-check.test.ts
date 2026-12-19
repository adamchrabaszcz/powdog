import { describe, expect, it } from 'vitest';
import { checkRun } from './run-check.ts';
import { MODES, type Mode, type Ranking, type Score } from './scoring/index.ts';
import type { SharedRun } from './store.ts';

// Only a whole run is stored (#75): a partial one would replace good picks with fewer.

const score = (spotId: string, mode: Mode): Score => ({
  spotId,
  date: '2026-11-30',
  mode,
  score: 60,
  excluded: false,
  scoreIfAllowed: null,
  failedRules: 0,
  facts: 0,
  notes: 1,
  confidence: 'high',
  confidenceWhy: null,
  avalancheLevel: 'unknown',
  reasons: ['avalanche level not available: check the bulletin before going'],
});
const whole = (): SharedRun => ({
  runAt: '2026-11-30T04:17:00.000Z',
  ranking: Object.fromEntries(MODES.map((m) => [m, { '2026-11-30': [score('a', m), score('b', m)] }])) as unknown as Ranking,
  spotNames: { a: 'A', b: 'B' },
  problems: ['c: no forecast data'],
  history: [
    { spotId: 'a', gz: 'H4sIAAAAAAAAA6uuBQBDv6ajAgAAAA==' },
    { spotId: 'b', gz: 'H4sIAAAAAAAAA6uuBQBDv6ajAgAAAA==' },
  ],
});
const problem = (change: (r: Record<string, any>) => void) => {
  const r = whole() as unknown as Record<string, any>;
  change(r);
  const out = checkRun(r);
  return 'problem' in out ? out.problem : null;
};

describe('checkRun', () => {
  it('takes a whole run, spots without data named in its problems', () => {
    expect(checkRun(whole())).toEqual({ run: whole() });
  });

  it('refuses anything that is not a run', () => {
    for (const v of [null, [], 'run', 1]) expect(checkRun(v)).toEqual({ problem: 'not a run' });
    expect(problem((r) => delete r.runAt)).toBe('no run time');
    expect(problem((r) => (r.problems = 'none'))).toBe('no problems list');
    expect(problem((r) => (r.spotNames = { a: 1 }))).toBe('no spot names');
  });

  it('refuses a run missing a mode, a day’s scores, or with a broken score', () => {
    expect(problem((r) => delete r.ranking.dog)).toBe('no days for dog');
    expect(problem((r) => (r.ranking.lift = {}))).toBe('no days for lift');
    expect(problem((r) => (r.ranking.lift['2026-11-30'] = []))).toBe('no scores for lift on 2026-11-30');
    expect(problem((r) => (r.ranking.lift['2026-11-30'][0].mode = 'dog'))).toBe('a broken score for lift on 2026-11-30');
    expect(problem((r) => delete r.ranking.dog['2026-11-30'][1].reasons)).toBe('a broken score for dog on 2026-11-30');
  });

  it('refuses a score without its avalanche level or how sure it is, never serving it without them', async () => {
    expect(problem((r) => delete r.ranking.dog['2026-11-30'][0].avalancheLevel)).toBe('a broken score for dog on 2026-11-30');
    for (const level of [0, 6, 2.5, '2', undefined])
      expect(problem((r) => (r.ranking.lift['2026-11-30'][0].avalancheLevel = level))).toBe('a broken score for lift on 2026-11-30');
    expect(problem((r) => delete r.ranking.splitboard['2026-11-30'][0].confidence)).toBe('a broken score for splitboard on 2026-11-30');
    expect(problem((r) => (r.ranking.splitboard['2026-11-30'][0].confidence = 'sure'))).toBe('a broken score for splitboard on 2026-11-30');
    // Every real value passes: a level, no bulletin, a bulletin not loaded.
    for (const level of [1, 5, null, 'unknown']) expect(problem((r) => (r.ranking.lift['2026-11-30'][0].avalancheLevel = level))).toBeNull();
  });

  it('refuses a run whose history misses a ranked spot, repeats one, or is not base64', () => {
    expect(problem((r) => r.history.pop())).toBe('no history row for b');
    expect(problem((r) => (r.history[1].spotId = 'a'))).toBe('two history rows for a');
    expect(problem((r) => (r.history[0].gz = 'not base64!'))).toBe('a broken history row');
    expect(problem((r) => (r.history[0].gz = 'H4sIA'))).toBe('a broken history row'); // atob would refuse it
    expect(problem((r) => delete r.history)).toBe('no history');
  });

  it('takes a run with or without a snowfall summary (#84), but not a broken one', () => {
    expect(problem((r) => (r.snow = { a: { '2026-11-30': { cm: 12.6, byModel: { gfs_seamless: 16.8 } } } }))).toBeNull();
    expect(problem((r) => (r.snow = { a: { '2026-11-30': { cm: '12' , byModel: {} } } }))).toBe('a broken snowfall summary');
    expect(problem((r) => (r.snow = { a: { '2026-11-30': { cm: 1, byModel: { gfs_seamless: null } } } }))).toBe('a broken snowfall summary');
    expect(problem((r) => (r.snow = []))).toBe('a broken snowfall summary');
  });

  it('takes a run with or without model coverage (#98), but not a broken one', () => {
    const area = { spotId: 'a', model: 'icon_d2', kind: 'area' };
    const range = { spotId: 'a', model: 'icon_d2', kind: 'range', from: '2026-10-05T07:00Z', to: '2026-12-03T19:00Z' };
    expect(problem((r) => (r.coverage = [area, range]))).toBeNull();
    expect(problem((r) => (r.coverage = [{ spotId: 'a', model: 'dmi_harmonie_arome_europe', kind: 'variables', variables: ['snow_depth'] }]))).toBeNull();
    expect(problem((r) => (r.coverage = [{ spotId: 'a', model: 'dmi_harmonie_arome_europe', kind: 'variables', variables: 'snow_depth' }]))).toBe('a broken model coverage list');
    expect(problem((r) => (r.coverage = [{ ...range, to: undefined }]))).toBe('a broken model coverage list');
    expect(problem((r) => (r.coverage = [{ spotId: 'a', model: 'icon_d2', kind: 'somewhere' }]))).toBe('a broken model coverage list');
    expect(problem((r) => (r.coverage = {}))).toBe('a broken model coverage list');
  });

  it('takes a run with or without plan ahead (#144), but not a broken one', () => {
    const w = { range: 'Jeseníky', spotId: 'praded', from: '2026-12-10', until: '2026-12-11', chancePct: 57, lo: 5, hi: 41, runs: 51 };
    expect(problem((r) => (r.planAhead = { at: '2026-12-05T10:07:00.000Z', windows: [w] }))).toBeNull();
    expect(problem((r) => (r.planAhead = { at: '2026-12-05T10:07:00.000Z', windows: [] }))).toBeNull();
    expect(problem((r) => (r.planAhead = { at: 'soon', windows: [] }))).toBe('a broken plan ahead');
    expect(problem((r) => (r.planAhead = { at: '2026-12-05T10:07:00.000Z', windows: [{ ...w, chancePct: '57%' }] }))).toBe('a broken plan ahead');
    expect(problem((r) => (r.planAhead = { at: '2026-12-05T10:07:00.000Z' }))).toBe('a broken plan ahead');
    // Its days (#178): optional, but whole when there.
    const days = { praded: { '2026-12-10': { cm: 4, hi: 18, chancePct: 35 } } };
    expect(problem((r) => (r.planAhead = { at: '2026-12-05T10:07:00.000Z', windows: [w], days }))).toBeNull();
    expect(problem((r) => (r.planAhead = { at: '2026-12-05T10:07:00.000Z', windows: [w], days: { praded: { '2026-12-10': { cm: 4, chancePct: 35 } } } }))).toBe('a broken plan ahead');
    // Its runs per day (#196): optional, but whole when there.
    const runs = { praded: { '2026-12-10': [0, 3, 12] } };
    expect(problem((r) => (r.planAhead = { at: '2026-12-05T10:07:00.000Z', windows: [w], days, runs }))).toBeNull();
    expect(problem((r) => (r.planAhead = { at: '2026-12-05T10:07:00.000Z', windows: [w], days, runs: { praded: { '2026-12-10': [0, '3'] } } }))).toBe('a broken plan ahead');
    expect(problem((r) => (r.planAhead = { at: '2026-12-05T10:07:00.000Z', windows: [w], days, runs: { praded: { '2026-12-10': 12 } } }))).toBe('a broken plan ahead');
  });

  it('takes a run with or without avalanche levels (#185), but not a broken one', () => {
    const r = { level: 2, from: '2026-12-05T23:00:00+00:00', until: '2026-12-06T23:00:00+00:00' };
    expect(problem((x) => (x.avalanche = { a: { '2026-12-06': r }, b: { '2026-12-06': { ...r, level: 'unknown' } } }))).toBeNull();
    expect(problem((x) => (x.avalanche = { a: { '2026-12-06': { ...r, level: 6 } } }))).toBe('a broken avalanche table');
    expect(problem((x) => (x.avalanche = { a: { '2026-12-06': { level: 2 } } }))).toBe('a broken avalanche table');
  });

  it('takes a run with or without station readings (#234), but not a broken one', () => {
    const n = { source: 'synop', stationId: '11643', name: 'Pec pod Sněžkou', elevM: 816, depthCm: 14, at: '2026-12-09T06:00:00.000Z', role: 'anchor', anchored: true };
    const at = (stations: unknown) => (x: Record<string, any>) => (x.stations = stations);
    expect(problem(() => {})).toBeNull(); // a run from before it
    expect(problem(at({ a: { top: n, base: { ...n, source: 'chmi', role: 'check', anchored: false } }, b: { top: { ...n, anchored: false, far: true } } }))).toBeNull();
    for (const broken of [
      { a: { middle: n } },
      { a: { top: { ...n, source: 'euregio' } } },
      { a: { top: { ...n, role: 'maybe' } } },
      { a: { top: { ...n, depthCm: -1 } } },
      { a: { top: { ...n, at: 'yesterday' } } },
      { a: { top: { ...n, anchored: 'yes' } } },
      { a: { top: { ...n, far: false } } },
      { a: n },
    ]) {
      expect(problem(at(broken))).toBe('a broken station readings table');
    }
  });

  it('takes a run with or without lift status (#252), but not a broken one', () => {
    const st = {
      at: '2026-12-14T07:12:00.000Z',
      reportAt: null,
      status: 'open',
      lifts: { open: 1, total: 9, list: [{ name: 'Luxtorpeda', open: true, top: true }] },
      routes: { open: 0, total: 17, openKm: 2.1, totalKm: null, list: [{ name: 'Trasa A', open: false, difficulty: 'difficult' }, { name: 'FIS', open: false, difficulty: 'other', high: true }] },
    };
    const at = (liftStatus: unknown) => (x: Record<string, any>) => (x.liftStatus = liftStatus);
    expect(problem(() => {})).toBeNull(); // a run from before it
    expect(problem(at({ a: st, b: { ...st, status: 'closed', reportAt: '2026-12-14T07:12:00.000Z' } }))).toBeNull();
    for (const broken of [
      { a: { ...st, status: 'no_report' } },
      { a: { ...st, at: 'today' } },
      { a: { ...st, lifts: { open: 1, total: 9 } } },
      { a: { ...st, lifts: { ...st.lifts, list: [{ name: 'Luxtorpeda', open: 'yes', top: true }] } } },
      { a: { ...st, routes: { ...st.routes, openKm: -1 } } },
      { a: { ...st, routes: { ...st.routes, list: [{ name: 'Trasa A', open: false, difficulty: 'black' }] } } },
      [st],
    ]) {
      expect(problem(at(broken))).toBe('a broken lift status table');
    }
  });

  it('takes a run with or without the short-range summary (#102), but not a broken one', () => {
    const good = { days: { a: { '2026-12-07': { hi: 13, chancePct: 50, runs: 60 } } }, twoDays: { a: { '2026-12-07': { chancePct: 40, runs: 60 } } } };
    expect(problem((x) => (x.shortRange = good))).toBeNull();
    expect(problem((x) => (x.shortRange = { days: {}, twoDays: {} }))).toBeNull();
    expect(problem((x) => (x.shortRange = { ...good, days: { a: { '2026-12-07': { hi: 13, chancePct: 150, runs: 60 } } } }))).toBe('a broken short-range summary');
    expect(problem((x) => (x.shortRange = { days: good.days }))).toBe('a broken short-range summary');
  });

  it('takes the bulletin’s problems (#186), but not a kind or aspect it doesn’t know', () => {
    const r = { level: 2, from: '2026-12-05T23:00:00+00:00', until: '2026-12-06T23:00:00+00:00' };
    const p = { type: 'wind_slab', aspects: ['N', 'NE'], lower: 2000, upper: 'treeline' };
    expect(problem((x) => (x.avalanche = { a: { '2026-12-06': { ...r, problems: [p, { ...p, type: 'new_snow', lower: null }] } } }))).toBeNull();
    expect(problem((x) => (x.avalanche = { a: { '2026-12-06': { ...r, problems: [{ ...p, type: 'slush' }] } } }))).toBe('a broken avalanche table');
    expect(problem((x) => (x.avalanche = { a: { '2026-12-06': { ...r, problems: [{ ...p, aspects: ['north'] }] } } }))).toBe('a broken avalanche table');
    expect(problem((x) => (x.avalanche = { a: { '2026-12-06': { ...r, problems: [{ ...p, lower: '2000' }] } } }))).toBe('a broken avalanche table');
    expect(problem((x) => (x.avalanche = { a: { '2026-12-06': { ...r, problems: 'none' } } }))).toBe('a broken avalanche table');
  });

  it('takes a run with or without day facts (#176), but not a broken one, so a renamed field is never served', () => {
    const snow = { freshCm: 12, quality: 'light', surface: 'powder', crust: false, newSnowOnCrust: true, rainOnSnow: false, windPacked: false };
    const f = { cloudPct: 20, sunFrom: 10, sunTo: 14, windKmh: 22, gustKmh: null, tempMinC: -6, tempMaxC: -2, snowingCm: 0, rainMm: null, snow: { N: snow, S: { ...snow, quality: null } } };
    const facts = (d: unknown) => (r: Record<string, any>) => (r.facts = { a: { '2026-11-30': d } });
    expect(problem(facts(f))).toBeNull();
    expect(problem((r) => (r.facts = {}))).toBeNull();
    expect(problem(facts({ ...f, cloudPct: '20%' }))).toBe('a broken day facts table');
    expect(problem(facts({ ...f, windKmh: undefined }))).toBe('a broken day facts table'); // renamed away
    expect(problem(facts({ ...f, snow: { N: { ...snow, newSnowOnCrust: 'yes' } } }))).toBe('a broken day facts table');
    expect(problem(facts({ ...f, snow: undefined }))).toBe('a broken day facts table');
    expect(problem((r) => (r.facts = []))).toBe('a broken day facts table');
  });

  it('takes day facts with or without the base (#231), but not a broken one', () => {
    const snow = { freshCm: 0, quality: null, surface: 'none', crust: false, newSnowOnCrust: false, rainOnSnow: false, windPacked: false };
    const f = { cloudPct: 20, sunFrom: 10, sunTo: 14, windKmh: 22, gustKmh: null, tempMinC: -6, tempMaxC: -2, snowingCm: 0, rainMm: null, snow: { N: snow } };
    const facts = (d: unknown) => (r: Record<string, any>) => (r.facts = { a: { '2026-11-30': d } });
    expect(problem(facts({ ...f, base: { heightM: 690, depthCm: 0, snowFromM: 950 } }))).toBeNull();
    expect(problem(facts({ ...f, base: { heightM: 690, depthCm: 4 } }))).toBeNull(); // no new snow that day
    expect(problem(facts(f))).toBeNull(); // a run from before it
    expect(problem(facts({ ...f, base: { heightM: 690, depthCm: -1 } }))).toBe('a broken day facts table');
    expect(problem(facts({ ...f, base: { heightM: '690 m', depthCm: 4 } }))).toBe('a broken day facts table');
    expect(problem(facts({ ...f, base: { heightM: 690, depthCm: 4, snowFromM: null } }))).toBe('a broken day facts table');
    expect(problem(facts({ ...f, base: 12 }))).toBe('a broken day facts table');
  });

  it('takes day facts with or without the sun share and above the clouds (#264), but not broken ones', () => {
    const snow = { freshCm: 0, quality: null, surface: 'none', crust: false, newSnowOnCrust: false, rainOnSnow: false, windPacked: false };
    const f = { cloudPct: 95, sunFrom: 10, sunTo: 14, windKmh: 22, gustKmh: null, tempMinC: -6, tempMaxC: -2, snowingCm: 0, rainMm: null, snow: { N: snow } };
    const facts = (d: unknown) => (r: Record<string, any>) => (r.facts = { a: { '2026-12-14': d } });
    expect(problem(facts({ ...f, sunPct: 75, aboveClouds: true }))).toBeNull();
    expect(problem(facts({ ...f, sunPct: null }))).toBeNull(); // no sun data that day
    expect(problem(facts(f))).toBeNull(); // a run from before it
    expect(problem(facts({ ...f, sunPct: '75%' }))).toBe('a broken day facts table');
    expect(problem(facts({ ...f, sunPct: 75, aboveClouds: 'yes' }))).toBe('a broken day facts table');
  });

  it('takes a side’s snow with or without the top’s depth and its state (#241), but not a broken one', () => {
    const snow = { freshCm: 0, quality: null, surface: 'none', crust: false, newSnowOnCrust: false, rainOnSnow: false, windPacked: false };
    const f = { cloudPct: 20, sunFrom: 10, sunTo: 14, windKmh: 22, gustKmh: null, tempMinC: -6, tempMaxC: -2, snowingCm: 0, rainMm: null };
    const facts = (s: unknown) => (r: Record<string, any>) => (r.facts = { a: { '2026-11-30': { ...f, snow: { N: s } } } });
    for (const depthState of ['enough', 'thin', 'out']) expect(problem(facts({ ...snow, depthCm: 12, depthState }))).toBeNull();
    expect(problem(facts(snow))).toBeNull(); // a run from before it
    expect(problem(facts({ ...snow, depthCm: -1, depthState: 'out' }))).toBe('a broken day facts table');
    expect(problem(facts({ ...snow, depthCm: 12, depthState: 'deep' }))).toBe('a broken day facts table');
  });

  it('takes a band rated on part of a spot’s heights (#231), but not a broken one', () => {
    const r = { level: 1, from: '2026-12-10T16:00:00+01:00', until: '2026-12-11T16:00:00+01:00' };
    const at = (rated: unknown) => (x: Record<string, any>) => (x.avalanche = { a: { '2026-12-11': { ...r, rated } } });
    expect(problem(at({ level: 1, lowerM: 1300, upperM: null }))).toBeNull();
    expect(problem(at({ level: 3, lowerM: 1000, upperM: 1300 }))).toBeNull();
    expect(problem(at({ level: 'unknown', lowerM: 1300, upperM: null }))).toBe('a broken avalanche table');
    expect(problem(at({ level: 1, lowerM: '1300', upperM: null }))).toBe('a broken avalanche table');
    expect(problem(at({ level: 1, lowerM: 1300 }))).toBe('a broken avalanche table');
  });
});
