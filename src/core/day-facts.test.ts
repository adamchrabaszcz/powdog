import { describe, expect, it } from 'vitest';
import { baseWords, dayFacts, factsFor, factsOf } from './day-facts.ts';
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
  daytime: { windMaxKmh: 22.4, gustMaxKmh: 41.6, cloudMeanPct: 38.7, sunMeanPct: 52.4, tempMinC: -6.04, tempMaxC: -1.96 },
  precip: { snowCm: 1.2, rainMm: 0 },
  dogWindow: { fromHour: 10, toHour: 14, cloudMeanPct: 12, sunMeanPct: 87.6, windMaxKmh: 15, gustMaxKmh: 20, tempMinC: -5, tempMaxC: -2 },
  snowSpreadMm: 2,
  modelDepthsCm: [],
  depth: { cm: 60, source: null },
  avalancheLevel: 2,
  ...over,
});

describe('factsOf', () => {
  it('carries the day’s weather, sun window and the side’s snow as rounded numbers', () => {
    expect(factsOf(day('praded', '2026-11-30', { side: { exposure: 'N', note: null } }))).toEqual({
      cloudPct: 39,
      sunFrom: 10,
      sunTo: 14,
      // The sunniest stretch's share of sun, whole % (#264); not above the clouds, so no flag.
      sunPct: 88,
      windKmh: 22,
      gustKmh: 42,
      tempMinC: -6,
      tempMaxC: -2,
      snowingCm: 1.2,
      rainMm: 0,
      snow: {
        N: {
          freshCm: 12,
          quality: 'light',
          surface: 'powder',
          // A loaded crust is an avalanche warning sign, kept apart from a crust to ride on (#177 review).
          crust: false,
          newSnowOnCrust: true,
          rainOnSnow: false,
          windPacked: true,
          // The top's depth scoring uses, and whether it's enough on grassy ground (#241).
          depthCm: 60,
          depthState: 'enough',
        },
      },
    });
  });

  it('judges the top’s depth by the ground rule: enough, thin on grassy ground under the mixed minimum, out under the ground’s (#241)', () => {
    const state = (cm: number, ground: SpotDay['spot']['ground']) =>
      factsOf(day('praded', '2026-11-30', { depth: { cm, source: null }, spot: { id: 'praded', name: 'praded', lifts: true, dogs: 'leash', ground } })).snow.flat!;
    // Grassy: 10 cm minimum, mixed from 25.
    expect([state(9.6, 'grassy').depthState, state(10, 'grassy').depthState, state(24, 'grassy').depthState, state(25, 'grassy').depthState]).toEqual([
      'out',
      'thin',
      'thin',
      'enough',
    ]);
    // Judged unrounded, shown rounded: 9.6 cm is out, though it reads 10.
    expect(state(9.6, 'grassy').depthCm).toBe(10);
    // Mixed, rocky, glacier: out under their own minimum, never thin.
    expect([state(24, 'mixed').depthState, state(25, 'mixed').depthState]).toEqual(['out', 'enough']);
    expect([state(49, 'rocky').depthState, state(50, 'rocky').depthState]).toEqual(['out', 'enough']);
    expect([state(14, 'glacier').depthState, state(15, 'glacier').depthState]).toEqual(['out', 'enough']);
  });

  it('leaves out what it doesn’t know: no sun window without sun or cloud, no sums from an older SpotDay', () => {
    const { precip: _, ...older } = day('praded', '2026-11-30', { dogWindow: null });
    expect(factsOf(older)).toMatchObject({ sunFrom: null, sunTo: null, sunPct: null, snowingCm: null, rainMm: null });
    expect(factsOf(older)).not.toHaveProperty('aboveClouds');
  });

  it('says when the sunniest stretch is above the clouds (#264): sun at the top over a sea of low cloud', () => {
    const window = day('x', 'x').dogWindow!;
    const at = (sunMeanPct: number, lowCloudMeanPct: number | null) => factsOf(day('praded', '2026-12-14', { dogWindow: { ...window, sunMeanPct, lowCloudMeanPct } }));
    expect(at(75, 95)).toMatchObject({ sunPct: 75, aboveClouds: true });
    expect(at(75, 30)).not.toHaveProperty('aboveClouds'); // thin high cloud: sunny, not above the clouds
    expect(at(50, 95)).not.toHaveProperty('aboveClouds'); // in the cloud
    expect(at(75, null)).not.toHaveProperty('aboveClouds'); // no low cloud data: never guessed
  });

  it('carries the base’s snow when the day has it, and nothing for a spot without a base (#231)', () => {
    const base = { heightM: 800, depthCm: 3, snowFromM: 1050 };
    expect(factsOf(day('praded', '2026-11-30', { base })).base).toEqual(base);
    expect(factsOf(day('praded', '2026-11-30'))).not.toHaveProperty('base');
  });
});

describe('baseWords (#231)', () => {
  it('says the bottom’s snow as approximate, and where new snow falls down to only when there is some (#241: "bottom")', () => {
    expect(baseWords({ heightM: 690, depthCm: 12, snowFromM: 950 })).toBe('~ bottom 12 cm (690 m) · snow from ~950 m');
    expect(baseWords({ heightM: 690, depthCm: 0 })).toBe('~ bottom 0 cm (690 m)');
  });
});

describe('dayFacts', () => {
  it('keeps the weather once per spot and date, and the snow of every side, so a score’s side finds its own (#177 review)', () => {
    const table = dayFacts([
      day('praded', '2026-11-30', { side: { exposure: 'N', note: null } }),
      day('praded', '2026-11-30', { side: { exposure: 'S', note: 'south side: crust' }, snowpack: { ...day('x', 'x').snowpack, newSnow24hCm: 3, surface: 'crust' } }),
      day('praded', '2026-12-01'),
      day('snieznik', '2026-11-30'),
    ]);
    expect(Object.keys(table)).toEqual(['praded', 'snieznik']);
    expect(Object.keys(table.praded!)).toEqual(['2026-11-30', '2026-12-01']);
    const both = table.praded!['2026-11-30']!;
    expect(Object.keys(both.snow)).toEqual(['N', 'S']);
    expect([both.snow.N!.freshCm, both.snow.S!.freshCm, both.snow.S!.surface]).toEqual([12, 3, 'crust']);
    // A day without a side is the open slope.
    expect(Object.keys(table.praded!['2026-12-01']!.snow)).toEqual(['flat']);
  });
});

describe('Score.side', () => {
  it('names the side a score is for, so its picture shows that side’s snow', async () => {
    const { scoreDay } = await import('./scoring/index.ts');
    expect(scoreDay(day('praded', '2026-11-30', { side: { exposure: 'NE', note: null } }), 'lift').side).toBe('NE');
    expect(scoreDay(day('praded', '2026-11-30'), 'lift').side).toBeUndefined();
  });
});

describe('factsFor', () => {
  it('keeps only the spots a view names, and is empty for a run without facts', () => {
    const table = dayFacts([day('praded', '2026-11-30'), day('snieznik', '2026-11-30')]);
    expect(Object.keys(factsFor(table, ['snieznik', 'nowhere']))).toEqual(['snieznik']);
    expect(factsFor(undefined, ['praded'])).toEqual({});
  });
});
