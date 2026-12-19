import { describe, expect, it } from 'vitest';
import forecastFixture from '../fixtures/open-meteo-forecast.json' with { type: 'json' };
import { type ForecastQuery, type SpotSeries, parseForecast } from '../open-meteo.ts';
import { freshDensity } from '../snowpack/settings.ts';
import {
  DEFAULT_SCORING,
  type ScoringSettings,
  bestWindow,
  blend,
  daytimeHours,
  daytimePrecip,
  daytimeWeather,
  localTime,
  localise,
  modelWeight,
  snowSpreadMm,
  sunShare,
  withStandIns,
} from './index.ts';

const query: ForecastQuery = {
  locations: [
    { id: 'praded', lat: 50.083, lon: 17.231, elevationM: 1491 },
    { id: 'kasprowy-wierch', lat: 49.232, lon: 19.982, elevationM: 1987 },
  ],
  variables: ['snowfall', 'temperature_2m', 'wind_speed_10m', 'freezing_level_height', 'cloud_cover'],
  models: ['ecmwf_ifs025', 'gfs_seamless', 'icon_d2'],
  forecastDays: 2,
};
const praded = parseForecast(forecastFixture, query).series[0]!;

describe('localTime', () => {
  it('converts UTC to Polish time in winter (UTC+1)', () => {
    expect(localTime('2026-11-27T07:00Z', 'Europe/Warsaw')).toEqual({ date: '2026-11-27', hour: 8, weekday: 5 });
  });

  it('and in summer (UTC+2)', () => {
    expect(localTime('2026-07-01T06:00Z', 'Europe/Warsaw').hour).toBe(8);
  });

  it('rolls the date over at local midnight', () => {
    expect(localTime('2026-11-27T23:30Z', 'Europe/Warsaw').date).toBe('2026-11-28');
  });
});

describe('blend', () => {
  const EQUAL: ScoringSettings = { ...DEFAULT_SCORING, modelWeights: {} };
  // The recorded fixture has snowfall, not snow water; the weighting is the same for any variable.
  const ICON_2X: ScoringSettings = { ...DEFAULT_SCORING, modelWeights: { snowfall: { icon_d2: 2 } } };

  it('averages the models that have a value, hour by hour, with equal weights', () => {
    // First hour on the recorded day: ECMWF 0.49, GFS 0.42, ICON-D2 0.28 cm.
    expect(blend(praded, 'snowfall', EQUAL)[0]).toBeCloseTo((0.49 + 0.42 + 0.28) / 3, 5);
  });

  it('counts a model more when the settings weigh it more (#39)', () => {
    expect(blend(praded, 'snowfall', ICON_2X)[0]).toBeCloseTo((0.49 + 0.42 + 2 * 0.28) / 4, 5);
  });

  it('weighs the high-resolution models (ICON-D2, DMI) twice for snow water and rain by default, everything else equally (#39, #104)', () => {
    for (const m of ['icon_d2', 'dmi_harmonie_arome_europe'] as const) {
      expect(modelWeight(m, 'snowfall_water_equivalent', DEFAULT_SCORING)).toBe(2);
      expect(modelWeight(m, 'rain', DEFAULT_SCORING)).toBe(2);
      expect(modelWeight(m, 'temperature_2m', DEFAULT_SCORING)).toBe(1);
    }
    expect(modelWeight('ecmwf_ifs', 'snowfall_water_equivalent', DEFAULT_SCORING)).toBe(1);
    expect(modelWeight('gfs_seamless', 'snowfall_water_equivalent', DEFAULT_SCORING)).toBe(1);
  });

  it('blends four models, and lets DMI carry the high-resolution weight alone where ICON-D2 is missing (#104)', () => {
    const swe = (icon: number | null): SpotSeries => ({
      id: 'kasprowy-wierch',
      times: ['2026-12-05T06:00Z'],
      values: {
        ecmwf_ifs: { snowfall_water_equivalent: [1] },
        gfs_seamless: { snowfall_water_equivalent: [1] },
        icon_d2: { snowfall_water_equivalent: [icon] },
        dmi_harmonie_arome_europe: { snowfall_water_equivalent: [4] },
      },
    });
    expect(blend(swe(4), 'snowfall_water_equivalent', DEFAULT_SCORING)[0]).toBeCloseTo((1 + 1 + 2 * 4 + 2 * 4) / 6, 5); // 3 mm
    expect(blend(swe(null), 'snowfall_water_equivalent', DEFAULT_SCORING)[0]).toBeCloseTo((1 + 1 + 2 * 4) / 4, 5); // 2.5 mm, not 2
  });

  it('keeps equal weights for a variable the settings leave out', () => {
    const temps = (['ecmwf_ifs025', 'gfs_seamless', 'icon_d2'] as const).map((m) => praded.values[m]!.temperature_2m![0]!);
    expect(blend(praded, 'temperature_2m', ICON_2X)[0]).toBeCloseTo(temps.reduce((a, b) => a + b, 0) / 3, 5);
  });

  it('skips a model without data instead of counting it as zero', () => {
    // ECMWF has no freezing level at all; the blend uses GFS (60 m) and ICON-D2 (720 m).
    expect(blend(praded, 'freezing_level_height', DEFAULT_SCORING)[0]).toBe((60 + 720) / 2);
  });

  it('falls back to the plain mean of the others where ICON-D2 has no value', () => {
    // Sunday 29 Nov 2026 at Praděd, as the models had it on the 28th: ECMWF 0, GFS 4, ICON-D2 26 cm;
    // the second hour is past ICON-D2's horizon.
    const sunday: SpotSeries = {
      id: 'praded',
      times: ['2026-11-29T06:00Z', '2026-11-29T07:00Z'],
      values: { ecmwf_ifs025: { snowfall: [0, 0] }, gfs_seamless: { snowfall: [4, 4] }, icon_d2: { snowfall: [26, null] } },
    };
    const [weighted, past] = blend(sunday, 'snowfall', ICON_2X);
    expect(weighted).toBeCloseTo((0 + 4 + 2 * 26) / 4, 5); // 14 cm, against 10 with equal weights
    expect(blend(sunday, 'snowfall', EQUAL)[0]).toBeCloseTo(10, 5);
    expect(past).toBe(2);
  });

  it('is null in an hour no model has', () => {
    const empty: SpotSeries = { id: 'x', times: ['2026-11-29T06:00Z'], values: { icon_d2: { snowfall: [null] } } };
    expect(blend(empty, 'snowfall', DEFAULT_SCORING)[0]).toBeNull();
  });
});

describe('withStandIns: ICON-EU where ICON-D2 is missing, never both (#114)', () => {
  const times = ['2026-12-05T06:00Z', '2026-12-05T07:00Z', '2026-12-05T08:00Z'];
  const series = (icon: SpotSeries['values']['icon_d2']): SpotSeries => ({
    id: 'x',
    times,
    values: {
      ecmwf_ifs: { snowfall_water_equivalent: [1, 1, 1], snow_depth: [0.1, 0.1, 0.1] },
      ...(icon ? { icon_d2: icon } : {}),
      icon_eu: { snowfall_water_equivalent: [5, 5, 5], snow_depth: [0.12, 0.12, 0.12] },
    },
  });

  it('keeps ICON-EU only in the hours ICON-D2 has no value, ICON-D2 untouched', () => {
    const out = withStandIns(series({ snowfall_water_equivalent: [4, null, null], snow_depth: [0.33, null, null] }), DEFAULT_SCORING);
    expect(out.values.icon_eu!.snowfall_water_equivalent).toEqual([null, 5, 5]);
    expect(out.values.icon_d2!.snowfall_water_equivalent).toEqual([4, null, null]);
  });

  it('never blends the two in one hour, and gives ICON-EU the same double weight once ICON-D2 ends', () => {
    const out = withStandIns(series({ snowfall_water_equivalent: [4, null, null] }), DEFAULT_SCORING);
    const blended = blend(out, 'snowfall_water_equivalent', DEFAULT_SCORING);
    expect(blended[0]).toBeCloseTo((1 + 2 * 4) / 3, 5); // ECMWF and ICON-D2, not ICON-EU too
    expect(blended[1]).toBeCloseTo((1 + 2 * 5) / 3, 5); // ICON-EU in ICON-D2's place
  });

  it('swaps snow depth by spot only: inside ICON-D2’s area ICON-EU’s depth is dropped, even past ICON-D2’s horizon', () => {
    const out = withStandIns(series({ snowfall_water_equivalent: [4, null, null], snow_depth: [0.33, null, null] }), DEFAULT_SCORING);
    expect(out.values.icon_eu!.snow_depth).toEqual([null, null, null]);
  });

  it('keeps ICON-EU whole at a spot outside ICON-D2’s area, under its own name', () => {
    const outside = series(undefined);
    expect(withStandIns(outside, DEFAULT_SCORING).values.icon_eu).toEqual(outside.values.icon_eu);
    // ICON-D2 asked for but all empty (how Open-Meteo answers outside its area in a multi-model request)
    const empty = withStandIns(series({ snowfall_water_equivalent: [null, null, null], snow_depth: [null, null, null] }), DEFAULT_SCORING);
    expect(empty.values.icon_eu).toEqual(outside.values.icon_eu);
  });

  it('changes nothing without stand-ins in the settings', () => {
    const s = series({ snowfall_water_equivalent: [4, null, null] });
    expect(withStandIns(s, { ...DEFAULT_SCORING, standIns: {} })).toEqual(s);
  });
});

describe('bestWindow: the dog’s sunniest stretch (#42)', () => {
  // Sun 29 Nov 2026, UTC hours 0–23; local (UTC+1) 08:00–16:00 is UTC 07–14.
  const times = Array.from({ length: 24 }, (_, i) => new Date(Date.UTC(2026, 10, 29, i)).toISOString());
  const local = localise(times, DEFAULT_SCORING);
  const byLocalHour = (f: (localHour: number) => number) => times.map((_, i) => f(i + 1));
  const day = (cloud: (h: number) => number, wind: (h: number) => number = () => 10, temp: (h: number) => number = () => -8): SpotSeries => ({
    id: 'x',
    times,
    values: { icon_d2: { cloud_cover: byLocalHour(cloud), wind_speed_10m: byLocalHour(wind), wind_gusts_10m: byLocalHour(wind), temperature_2m: byLocalHour(temp) } },
  });

  it('finds a clear morning before a cloudy afternoon, like Szrenica on Sunday', () => {
    // Cloud only, as runs from before #264: the sun share is 100 − the cloud.
    const w = bestWindow(day((h) => (h < 12 ? 10 : 90)), local, '2026-11-29', 4, DEFAULT_SCORING);
    expect(w).toEqual({
      fromHour: 8,
      toHour: 12,
      cloudMeanPct: 10,
      sunMeanPct: 90,
      modelSunPct: [90],
      lowCloudMeanPct: null,
      windMaxKmh: 10,
      gustMaxKmh: 10,
      tempMinC: -8,
      tempMaxC: -8,
    });
  });

  it('keeps each model’s own sun over the window, only from models with every hour (#140, #264)', () => {
    const two = day((h) => (h < 12 ? 10 : 90));
    // ECMWF with its minutes of sun (30 of 60: 50%), GFS without one hour of anything: left out.
    two.values.ecmwf_ifs = { sunshine_duration: byLocalHour(() => 1800), cloud_cover: byLocalHour(() => 95) };
    two.values.gfs_seamless = { cloud_cover: byLocalHour((h) => (h === 9 ? NaN : 0)).map((x) => (Number.isNaN(x) ? null : x)) };
    expect(bestWindow(two, local, '2026-11-29', 4, DEFAULT_SCORING)?.modelSunPct).toEqual([90, 50]);
  });

  it('picks the window with the most sun, not the least cloud (#264): a top above the afternoon’s sea of cloud', () => {
    // Morning: 40% cloud but fog at the top, 10 min of sun an hour. Afternoon: 95% cloud below, 54 min of sun an hour.
    const s = day((h) => (h < 12 ? 40 : 95));
    // Stamped at an hour's end: the value at 13:00 is the hour 12:00–13:00.
    s.values.icon_d2!.sunshine_duration = byLocalHour((h) => (h <= 12 ? 600 : 3240));
    s.values.icon_d2!.cloud_cover_low = byLocalHour((h) => (h < 12 ? 20 : 90));
    const w = bestWindow(s, local, '2026-11-29', 4, DEFAULT_SCORING)!;
    expect(w.fromHour).toBe(12);
    expect(w.sunMeanPct).toBe(90);
    expect(w.cloudMeanPct).toBe(95);
    expect(w.lowCloudMeanPct).toBe(90); // the low cloud over that window, blended
  });

  it('is null without sun or cloud data', () => {
    const none: SpotSeries = { id: 'x', times, values: { icon_d2: { cloud_cover: times.map(() => null), sunshine_duration: times.map(() => null) } } };
    expect(bestWindow(none, local, '2026-11-29', 4, DEFAULT_SCORING)).toBeNull();
  });

  it('judges wind and cold inside the window only', () => {
    const w = bestWindow(day((h) => (h < 12 ? 10 : 90), (h) => (h >= 13 ? 50 : 10), (h) => (h >= 14 ? -20 : -8)), local, '2026-11-29', 4, DEFAULT_SCORING);
    expect(w?.windMaxKmh).toBe(10);
    expect(w?.tempMinC).toBe(-8);
    expect(w?.tempMaxC).toBe(-8);
  });

  it('finds an afternoon clearing too, and takes the earlier of equal windows', () => {
    expect(bestWindow(day((h) => (h >= 12 ? 0 : 80)), local, '2026-11-29', 4, DEFAULT_SCORING)?.fromHour).toBe(12);
    expect(bestWindow(day(() => 30), local, '2026-11-29', 4, DEFAULT_SCORING)?.fromHour).toBe(8);
  });

  it('reads the minutes of sun stamped at an hour’s end as that hour’s (#264 review): 13:00’s value is 12:00–13:00', () => {
    const s = day(() => 100);
    s.values.icon_d2!.sunshine_duration = byLocalHour((h) => (h === 13 ? 3600 : 0));
    const hours = sunShare(s, DEFAULT_SCORING);
    const at = (localHour: number) => hours[localHour - 1];
    expect([at(12), at(13)]).toEqual([100, 0]);
    expect(bestWindow(s, local, '2026-11-29', 1, DEFAULT_SCORING)?.fromHour).toBe(12);
  });
});

describe('sunShare: the share of each hour in sun (#264)', () => {
  // Each value of sunshine_duration sums the hour before its stamp: the first stamp, 09:00, is 08:00–09:00, before the series.
  const times = ['2026-12-14T09:00Z', '2026-12-14T10:00Z', '2026-12-14T11:00Z', '2026-12-14T12:00Z'];
  const EQUAL: ScoringSettings = { ...DEFAULT_SCORING, modelWeights: {} };

  it('comes from each model’s minutes of sun, blended, not from total cloud', () => {
    // Szrenica, 14 Dec: 95% total cloud, the top in sun 45 and 15 min of the hour.
    const s: SpotSeries = {
      id: 'x',
      times,
      values: {
        gfs_seamless: { sunshine_duration: [null, 2700, 3600, 0], cloud_cover: [95, 95, 95, 95] },
        icon_d2: { sunshine_duration: [null, 900, 3600, 0], cloud_cover: [95, 95, 95, 95] },
      },
    };
    // The last hour has no later stamp: its sun isn't known yet, so it falls back to 100 − the cloud.
    expect(sunShare(s, EQUAL)).toEqual([50, 100, 0, 5]);
  });

  it('falls back to 100 − the blended cloud in an hour no model has minutes of sun for, and is null with neither', () => {
    const s: SpotSeries = {
      id: 'x',
      times: times.slice(0, 3),
      values: {
        gfs_seamless: { sunshine_duration: [null, 3600, null], cloud_cover: [90, 20, null] },
        icon_d2: { cloud_cover: [10, 40, null] },
      },
    };
    // Hour 1: GFS's sun alone, the cloud not counted; hour 2: 100 − (20 + 40) / 2; hour 3: nothing.
    expect(sunShare(s, EQUAL)).toEqual([100, 70, null]);
  });

  it('gives the daytime’s mean sun share next to its cloud', () => {
    const local = localise(praded.times, DEFAULT_SCORING);
    const w = daytimeWeather(praded, local, '2026-11-27', DEFAULT_SCORING);
    // The recorded response has no minutes of sun: 100 − its cloud.
    expect(w.sunMeanPct).toBeCloseTo(100 - w.cloudMeanPct!, 5);
  });
});

describe('daytimePrecip: what falls in the daytime window (#176)', () => {
  // Sun 29 Nov 2026, UTC hours 0–23; local (UTC+1) hour = UTC + 1.
  const times = Array.from({ length: 24 }, (_, i) => new Date(Date.UTC(2026, 10, 29, i)).toISOString());
  const local = localise(times, DEFAULT_SCORING);
  const at = (hours: Record<number, number>) => times.map((_, i) => hours[i + 1] ?? 0);

  it('sums the snow as it falls, by our density at each hour, and the rain, inside the window only', () => {
    const s: SpotSeries = {
      id: 'x',
      times,
      values: { icon_d2: { snowfall_water_equivalent: at({ 10: 1, 11: 1, 20: 5 }), rain: at({ 15: 0.5, 6: 3 }), temperature_2m: times.map(() => -8) } },
    };
    const cm = Math.round(((2 * 100) / freshDensity(-8)) * 10) / 10;
    expect(daytimePrecip(s, local, '2026-11-29', DEFAULT_SCORING)).toEqual({ snowCm: cm, rainMm: 0.5 });
  });

  it('is null where no hour has a value', () => {
    const none: SpotSeries = { id: 'x', times, values: { icon_d2: { cloud_cover: times.map(() => 50) } } };
    expect(daytimePrecip(none, local, '2026-11-29', DEFAULT_SCORING)).toEqual({ snowCm: null, rainMm: null });
  });
});

describe('daytime window', () => {
  const local = localise(praded.times, DEFAULT_SCORING);

  it('takes 08:00–16:00 local time: eight hours', () => {
    const idx = daytimeHours(local, '2026-11-27', DEFAULT_SCORING);
    expect(idx).toHaveLength(8);
    expect(praded.times[idx[0]!]).toBe('2026-11-27T07:00Z');
  });

  it('summarises the day', () => {
    const w = daytimeWeather(praded, local, '2026-11-27', DEFAULT_SCORING);
    expect(w.cloudMeanPct).not.toBeNull();
    expect(w.windMaxKmh).toBeGreaterThan(0);
    expect(w.gustMaxKmh).toBeNull(); // gusts weren't in the recorded request: reported as unknown, not zero
  });

  it('works out local times once for a long series, fast enough for a Worker', () => {
    const times = Array.from({ length: 16 * 24 }, (_, i) => new Date(Date.UTC(2026, 11, 1, i)).toISOString());
    const started = Date.now();
    for (let spot = 0; spot < 20; spot++) localise(times, DEFAULT_SCORING);
    expect(Date.now() - started).toBeLessThan(500); // 20 spots × 16 days; was ~30 ms per spot-day before caching
  });
});

describe('snowSpreadMm: confidence comes from the snow water the score counts', () => {
  // Three models over 80 hours from midnight UTC, 2026-12-10; 08:00 local on 12-13 is hour 79.
  const times = Array.from({ length: 80 }, (_, i) => new Date(Date.UTC(2026, 11, 10, i)).toISOString());
  const local = localise(times, DEFAULT_SCORING);
  const series = (values: Record<string, (number | null)[]>): SpotSeries => ({
    id: 'x',
    times,
    values: Object.fromEntries(Object.entries(values).map(([m, v]) => [m, { snowfall_water_equivalent: v }])),
  });
  const flat = (mmPerHour: number) => times.map(() => mmPerHour);

  it('compares each model’s total over the 72 h up to 08:00', () => {
    const s = series({ ecmwf_ifs025: flat(0.5), gfs_seamless: flat(0.1), icon_d2: flat(0.3) });
    expect(snowSpreadMm(s, local, '2026-12-13', DEFAULT_SCORING)).toBe(Math.round(72 * 0.4 * 10) / 10);
  });

  it('sees disagreement on an overnight dump even when the scored day itself is dry', () => {
    const dump = (mm: number) => times.map((_, i) => (i >= 70 && i < 79 ? mm : 0)); // night before, dry after 08:00
    const s = series({ ecmwf_ifs025: dump(4), gfs_seamless: dump(0.5) });
    expect(snowSpreadMm(s, local, '2026-12-13', DEFAULT_SCORING)).toBeGreaterThan(DEFAULT_SCORING.confidence.lowFromSpreadMm);
  });

  it('leaves out a model that doesn’t cover the whole window', () => {
    const short = times.map((_, i) => (i < 48 ? 0.3 : null)); // horizon ends early, like ICON-D2
    const s = series({ ecmwf_ifs025: flat(0.2), gfs_seamless: flat(0.2), icon_d2: short });
    expect(snowSpreadMm(s, local, '2026-12-13', DEFAULT_SCORING)).toBe(0);
  });

  it('is null with fewer than two models covering the window', () => {
    expect(snowSpreadMm(series({ gfs_seamless: flat(0.2) }), local, '2026-12-13', DEFAULT_SCORING)).toBeNull();
  });

  it('is null, not a shorter window, when the series starts less than 72 h before 08:00', () => {
    // Without past days the series starts at midnight UTC on the scored day: 08:00 local is hour 7.
    // A 2 mm/h vs 0 mm/h disagreement must not shrink to a 7-hour spread and look like medium confidence.
    const s = series({ ecmwf_ifs025: flat(2), gfs_seamless: flat(0) });
    expect(snowSpreadMm(s, local, '2026-12-10', DEFAULT_SCORING)).toBeNull();
  });
});
