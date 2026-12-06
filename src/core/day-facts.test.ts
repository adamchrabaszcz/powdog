import { describe, expect, it } from 'vitest';
import { dayFacts, factsFor, factsOf } from './day-facts.ts';
import type { SpotDay } from './scoring/index.ts';

// Each day's weather as numbers (#176): what the phone page draws as icons.

const day = (id: string, date: string, over: Partial<SpotDay> = {}): SpotDay => ({
  spot: { id, name: id, lifts: true, dogs: 'leash', ground: 'grassy' },
  date,
  weekday: 0,
  snowpack: {
    depthCm: 60,
    newSnow24hCm: 12.4,
    newSnow72hCm: 20,
    newSnowQuality: 'light',
    surface: 'powder',
    flags: { crust: false, newSnowOnCrust: true, rainOnSnow: false, windPacked: true },
    gaps: { temperature: 0, snowfall: 0, rain: 0, wind: 0, cloud: 0 },
  },
  hoursSinceSnowfall: 10,
  daytime: { windMaxKmh: 22.4, gustMaxKmh: 41.6, cloudMeanPct: 38.7, tempMinC: -6.04, tempMaxC: -1.96 },
  precip: { snowCm: 1.2, rainMm: 0 },
  dogWindow: { fromHour: 10, toHour: 14, cloudMeanPct: 12, windMaxKmh: 15, gustMaxKmh: 20, tempMinC: -5, tempMaxC: -2 },
  snowSpreadMm: 2,
  modelDepthsCm: [],
  depth: { cm: 60, source: null },
  avalancheLevel: 2,
  ...over,
});

describe('factsOf', () => {
  it('carries the day’s weather, sun window and snow as rounded numbers', () => {
    expect(factsOf(day('praded', '2026-11-30'))).toEqual({
      cloudPct: 39,
      sunFrom: 10,
      sunTo: 14,
      windKmh: 22,
      gustKmh: 42,
      tempMinC: -6,
      tempMaxC: -2,
      freshCm: 12,
      quality: 'light',
      crust: true, // new snow on a crust is a crust under it
      rainOnSnow: false,
      windPacked: true,
      snowingCm: 1.2,
      rainMm: 0,
    });
  });

  it('leaves out what it doesn’t know: no sun window without cloud, no sums from an older SpotDay', () => {
    const { precip: _, ...older } = day('praded', '2026-11-30', { dogWindow: null });
    expect(factsOf(older)).toMatchObject({ sunFrom: null, sunTo: null, snowingCm: null, rainMm: null });
  });
});

describe('dayFacts', () => {
  it('keeps one per spot and date, the first side’s when a spot has several', () => {
    const table = dayFacts([
      day('praded', '2026-11-30'),
      day('praded', '2026-11-30', { snowpack: { ...day('x', 'x').snowpack, newSnow24hCm: 30 } }),
      day('praded', '2026-12-01'),
      day('snieznik', '2026-11-30'),
    ]);
    expect(Object.keys(table)).toEqual(['praded', 'snieznik']);
    expect(Object.keys(table.praded!)).toEqual(['2026-11-30', '2026-12-01']);
    expect(table.praded!['2026-11-30']!.freshCm).toBe(12);
  });
});

describe('factsFor', () => {
  it('keeps only the spots a view names, and is empty for a run without facts', () => {
    const table = dayFacts([day('praded', '2026-11-30'), day('snieznik', '2026-11-30')]);
    expect(Object.keys(factsFor(table, ['snieznik', 'nowhere']))).toEqual(['snieznik']);
    expect(factsFor(undefined, ['praded'])).toEqual({});
  });
});
