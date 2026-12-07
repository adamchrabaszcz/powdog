import { describe, expect, it } from 'vitest';
import type { SpotSeries } from './open-meteo.ts';
import { snowCm } from './snow-cm.ts';
import { daySnow, snowSoFarTodayCm } from './snowfall.ts';

// New snow per spot and local day (#84), from each model's snow water.

// Two local (Warsaw) days, 24 h each: 30 Nov 23:00 UTC is 1 Dec 00:00 in Warsaw.
const times = Array.from({ length: 48 }, (_, i) => new Date(Date.parse('2026-11-30T23:00:00Z') + i * 3_600_000).toISOString().replace(':00.000Z', 'Z'));
const flat = (mm: number, hours = 48) => Array.from({ length: 48 }, (_, i) => (i < hours ? mm : null));

describe('snowSoFarTodayCm (#192 review)', () => {
  it('counts today’s snow up to the hour it is now, as daySnow counts it, nothing after and nothing of yesterday', () => {
    const series: SpotSeries = { id: 'praded', times, values: { ecmwf_ifs025: { snowfall_water_equivalent: flat(1), temperature_2m: flat(-6) } } };
    // Tue 1 Dec 05:30 local (04:30 UTC): local midnight to 05:00 is 5 hours of 1 mm at −6 °C.
    const fiveHours = snowSoFarTodayCm(series, Date.parse('2026-12-01T04:30:00Z'));
    expect(fiveHours).toBe(Math.round(5 * snowCm(1, -6) * 10) / 10);
    // At local midnight nothing has fallen today yet.
    expect(snowSoFarTodayCm(series, Date.parse('2026-11-30T23:00:00Z'))).toBe(0);
    // In the day's last hour (23:30 local): the 23 hours before it, the same per-hour count as daySnow's 24.
    const late = snowSoFarTodayCm(series, Date.parse('2026-12-01T22:30:00Z'));
    expect(late).toBeCloseTo(23 * snowCm(1, -6), 0);
    expect(late).toBeLessThan(daySnow(series, ['2026-12-01'])['2026-12-01']!.cm);
  });
});

describe('daySnow', () => {
  it('sums each local day in cm at our fresh density, one scale with the snowpack (#193): blended and per model', () => {
    const series: SpotSeries = {
      id: 'praded',
      times,
      values: {
        ecmwf_ifs025: { snowfall_water_equivalent: flat(0.5), temperature_2m: flat(-10) }, // 12 mm a day, cold and light: 20 cm
        gfs_seamless: { snowfall_water_equivalent: flat(1), temperature_2m: flat(-1) }, // 24 mm a day, near 0 °C and wet: 13.3 cm
      },
    };
    // The blend: each model's own cm, then their mean, so it stays between them (#195 review). Converting the
    // blended water at the blended −5.5 °C would have given 22.5, above both; Open-Meteo's flat 0.7 cm per mm 12.6.
    expect(daySnow(series, ['2026-12-01', '2026-12-02'])).toEqual({
      '2026-12-01': { cm: 16.7, byModel: { ecmwf_ifs025: 20, gfs_seamless: 13.3 } },
      '2026-12-02': { cm: 16.7, byModel: { ecmwf_ifs025: 20, gfs_seamless: 13.3 } },
    });
  });

  it('leaves a model out of a day it doesn’t cover in full (ICON-D2 stops early)', () => {
    const series: SpotSeries = {
      id: 'praded',
      times,
      values: { ecmwf_ifs025: { snowfall_water_equivalent: flat(1), temperature_2m: flat(-5) }, icon_d2: { snowfall_water_equivalent: flat(2, 30), temperature_2m: flat(-5, 30) } },
    };
    const out = daySnow(series, ['2026-12-01', '2026-12-02']);
    expect(Object.keys(out['2026-12-01']!.byModel)).toEqual(['ecmwf_ifs025', 'icon_d2']);
    expect(Object.keys(out['2026-12-02']!.byModel)).toEqual(['ecmwf_ifs025']);
  });

  it('uses snowfall cm where a model has no snow water (#46), and skips dates with no hours', () => {
    const series: SpotSeries = { id: 'praded', times, values: { gfs_seamless: { snowfall: flat(0.7), temperature_2m: flat(-6) } } }; // 1 mm an hour
    const out = daySnow(series, ['2026-12-01', '2026-12-09']);
    expect(out).toEqual({ '2026-12-01': { cm: 30, byModel: { gfs_seamless: 30 } } }); // 24 mm at −6 °C
  });
});
