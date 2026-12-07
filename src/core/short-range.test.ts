import { describe, expect, it } from 'vitest';
import type { EnsembleSeries } from './open-meteo.ts';
import { ensembleSnowCm } from './plan-ahead.ts';
import { type Run, pooledRuns, runTotals, runsAgreement, runsConfidence, shortRangeQueries, shortRangeSummary } from './short-range.ts';
import type { Spot } from './spots.ts';

// Days 1–3 from the short-range ensembles (#102), on made-up runs. Places are made up.

const HOUR = 3_600_000;
const T0 = Date.parse('2026-12-07T00:00:00Z'); // Mon; Warsaw is UTC+1, so local midnight is 23:00 UTC the day before
const spot = (id: string) => ({ id, lat: 50, lon: 16, topElevationM: 1400 }) as Spot;

/** A run snowing `cmPerHour` every hour for `hours` hours from T0. */
const run = (cmPerHour: number, hours = 120, from = T0): Run => ({ from, cm: Array.from({ length: hours }, () => cmPerHour) });

describe('shortRangeQueries', () => {
  it('asks ICON-D2-EPS only for the spots in its area, ICON-EU-EPS for all, precipitation and temperature only', () => {
    const [d2, eu] = shortRangeQueries([spot('szrenica'), spot('jasna-chopok'), spot('praded')]);
    expect(d2).toMatchObject({ model: 'icon_d2_eps', forecastDays: 2, variables: ['precipitation', 'temperature_2m'] });
    expect(d2!.locations.map((l) => l.id)).toEqual(['szrenica', 'praded']); // Jasná is outside its area
    expect(eu).toMatchObject({ model: 'icon_eu_eps', forecastDays: 4 });
    expect(eu!.locations.map((l) => l.id)).toEqual(['szrenica', 'jasna-chopok', 'praded']);
    // Only spots outside: no ICON-D2-EPS request at all.
    expect(shortRangeQueries([spot('jasna-chopok')]).map((q) => q.model)).toEqual(['icon_eu_eps']);
  });
});

describe('pooledRuns', () => {
  it('pools every model’s runs per spot, each hour’s snow by our split and density, missing hours kept missing', () => {
    const times = ['2026-12-07T00:00Z', '2026-12-07T01:00Z'];
    const d2: EnsembleSeries = { id: 'a', times, members: { precipitation: [[1, 2], [0, null]], temperature_2m: [[-5, 3], [-5, -5]] } };
    const eu: EnsembleSeries = { id: 'a', times, members: { precipitation: [[1, 1]], temperature_2m: [[-5, -5]] } };
    const runs = pooledRuns([d2, eu]).a!;
    expect(runs).toHaveLength(3);
    expect(runs[0]).toEqual({ from: T0, cm: [ensembleSnowCm(1, -5), 0] }); // 3 °C: rain, no snow
    expect(runs[1]!.cm).toEqual([0, null]);
  });
});

describe('runTotals', () => {
  it('sums each run over the hours, leaving out a run without every one of them', () => {
    const runs = [run(1), run(2, 48), { from: T0, cm: [1, null, 1] }];
    expect(runTotals(runs, T0, T0 + 3 * HOUR)).toEqual([3, 6]);
    // The 48-hour run (D2's range) drops out past its end.
    expect(runTotals(runs, T0 + 40 * HOUR, T0 + 50 * HOUR)).toEqual([10]);
    expect(runTotals(runs, T0 - HOUR, T0 + HOUR)).toEqual([]); // before every run's first hour
  });
});

describe('runsAgreement and runsConfidence', () => {
  const ten = (cmPerHour: number[]) => cmPerHour.map((c) => run(c));

  it('counts the runs within 50% of the models’ snow still to fall, or 5 cm, whichever is wider', () => {
    // Over 10 hours the models give 20 cm: within 10 cm agrees (10–30 cm), i.e. 1–3 cm an hour.
    const runs = ten([1, 2, 2, 2, 3, 3, 0.5, 4, 2, 2]);
    expect(runsAgreement(runs, T0, T0 + 10 * HOUR, 20)).toEqual({ agree: 8, runs: 10 });
    // Little snow: 5 cm either way agrees.
    expect(runsAgreement(ten([0, 0, 0, 0.4, 0.4, 0, 0, 0, 0, 1]), T0, T0 + 10 * HOUR, 0)).toEqual({ agree: 9, runs: 10 });
  });

  it('has no say with nothing left to fall in the window, or too few runs', () => {
    expect(runsAgreement(ten([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]), T0 + 5 * HOUR, T0 + 5 * HOUR, 0)).toBeNull();
    expect(runsAgreement([run(1), run(1)], T0, T0 + HOUR, 1)).toBeNull(); // shortRange.minRuns is 10
    expect(runsConfidence(null)).toEqual({ confidence: 'high', reason: null });
  });

  it('keeps confidence high from 70% agreeing, medium down to 40%, low below, and says why', () => {
    expect(runsConfidence({ agree: 42, runs: 60 })).toEqual({ confidence: 'high', reason: null });
    expect(runsConfidence({ agree: 41, runs: 60 })).toEqual({ confidence: 'medium', reason: '41 of 60 runs agree on the snow still to come' });
    expect(runsConfidence({ agree: 24, runs: 60 }).confidence).toBe('medium');
    expect(runsConfidence({ agree: 23, runs: 60 }).confidence).toBe('low');
  });
});

describe('shortRangeSummary', () => {
  // Now: Mon 10:00 UTC, 11:00 in Warsaw; the runs start at Mon 00:00 UTC.
  const NOW = T0 + 10 * HOUR;
  // 12 runs: 6 snow 1 cm an hour, 6 none; EU-like, 120 hours.
  const runs = { a: [...Array.from({ length: 6 }, () => run(1)), ...Array.from({ length: 6 }, () => run(0))] };

  it('gives day 1 from now to midnight, days 2 and 3 whole days: the snowier runs’ cm and the chance of 10+ cm', () => {
    const { days } = shortRangeSummary(runs, NOW);
    // Day 1: 10:00–23:00 UTC (local midnight), 13 hours: 13 cm in half the runs.
    expect(days.a!['2026-12-07']).toEqual({ hi: 13, chancePct: 50, runs: 12 });
    // Days 2 and 3: 24 hours each.
    expect(days.a!['2026-12-08']).toEqual({ hi: 24, chancePct: 50, runs: 12 });
    expect(days.a!['2026-12-09']).toEqual({ hi: 24, chancePct: 50, runs: 12 });
    expect(Object.keys(days.a!)).toEqual(['2026-12-07', '2026-12-08', '2026-12-09']);
  });

  it('gives the two days from day 1 and from day 2, with the chance of the heads-up’s 15+ cm', () => {
    const { twoDays } = shortRangeSummary(runs, NOW);
    expect(twoDays.a).toEqual({ '2026-12-07': { chancePct: 50, runs: 12 }, '2026-12-08': { chancePct: 50, runs: 12 } });
  });

  it('counts the snow already fallen today in every run, so day 1 covers the whole day as its bar does (#192 review)', () => {
    // 18 cm fell overnight; every run is dry from now on.
    const dry = { a: Array.from({ length: 12 }, () => run(0)) };
    const { days, twoDays } = shortRangeSummary(dry, NOW, undefined, { a: 18 });
    expect(days.a!['2026-12-07']).toEqual({ hi: 18, chancePct: 100, runs: 12 }); // not "up to 0, 0%"
    expect(twoDays.a!['2026-12-07']).toEqual({ chancePct: 100, runs: 12 }); // the heads-up's 15+ cm, counted the same way
    // Tomorrow and the two days from tomorrow are untouched.
    expect(days.a!['2026-12-08']).toEqual({ hi: 0, chancePct: 0, runs: 12 });
    expect(twoDays.a!['2026-12-08']).toEqual({ chancePct: 0, runs: 12 });
  });

  it('leaves out a day too few runs cover: D2’s 48 hours alone don’t reach day 3', () => {
    const d2Only = { a: Array.from({ length: 12 }, () => run(1, 48)) };
    expect(Object.keys(shortRangeSummary(d2Only, NOW).days.a!)).toEqual(['2026-12-07', '2026-12-08']);
  });
});
