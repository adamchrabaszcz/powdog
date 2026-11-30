import { describe, expect, it } from 'vitest';
import type { SpotSeries } from './open-meteo.ts';
import { daySnow } from './snowfall.ts';

// New snow per spot and local day (#84), from each model's snow water.

// Two local (Warsaw) days, 24 h each: 30 Nov 23:00 UTC is 1 Dec 00:00 in Warsaw.
const times = Array.from({ length: 48 }, (_, i) => new Date(Date.parse('2026-11-30T23:00:00Z') + i * 3_600_000).toISOString().replace(':00.000Z', 'Z'));
const flat = (mm: number, hours = 48) => Array.from({ length: 48 }, (_, i) => (i < hours ? mm : null));

describe('daySnow', () => {
  it('sums each local day in cm (Open-Meteo’s 0.7 cm per mm), blended and per model', () => {
    const series: SpotSeries = {
      id: 'praded',
      times,
      values: {
        ecmwf_ifs025: { snowfall_water_equivalent: flat(0.5) }, // 12 mm a day → 8.4 cm
        gfs_seamless: { snowfall_water_equivalent: flat(1) }, // 24 mm a day → 16.8 cm
      },
    };
    expect(daySnow(series, ['2026-12-01', '2026-12-02'])).toEqual({
      '2026-12-01': { cm: 12.6, byModel: { ecmwf_ifs025: 8.4, gfs_seamless: 16.8 } },
      '2026-12-02': { cm: 12.6, byModel: { ecmwf_ifs025: 8.4, gfs_seamless: 16.8 } },
    });
  });

  it('leaves a model out of a day it doesn’t cover in full (ICON-D2 stops early)', () => {
    const series: SpotSeries = {
      id: 'praded',
      times,
      values: { ecmwf_ifs025: { snowfall_water_equivalent: flat(1) }, icon_d2: { snowfall_water_equivalent: flat(2, 30) } },
    };
    const out = daySnow(series, ['2026-12-01', '2026-12-02']);
    expect(Object.keys(out['2026-12-01']!.byModel)).toEqual(['ecmwf_ifs025', 'icon_d2']);
    expect(Object.keys(out['2026-12-02']!.byModel)).toEqual(['ecmwf_ifs025']);
  });

  it('uses snowfall cm where a model has no snow water (#46), and skips dates with no hours', () => {
    const series: SpotSeries = { id: 'praded', times, values: { gfs_seamless: { snowfall: flat(0.7) } } }; // 1 mm an hour
    const out = daySnow(series, ['2026-12-01', '2026-12-09']);
    expect(out).toEqual({ '2026-12-01': { cm: 16.8, byModel: { gfs_seamless: 16.8 } } });
  });
});
