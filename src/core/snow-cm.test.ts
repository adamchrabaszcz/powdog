import { describe, expect, it } from 'vitest';
import type { SpotSeries } from './open-meteo.ts';
import { blend, DEFAULT_SCORING } from './scoring/index.ts';
import { blendedSnowCm, depthWaterMm, modelSnowCm, snowCm } from './snow-cm.ts';
import { freshDensity } from './snowpack/settings.ts';

// The one conversion of snow water to fresh snow (#193).

const times = ['2026-12-07T00:00Z', '2026-12-07T01:00Z'];

describe('snowCm', () => {
  it('turns snow water into fresh snow at the density of its temperature: light when cold, heavy near 0 °C', () => {
    expect(snowCm(1, -10)).toBeCloseTo(100 / freshDensity(-10));
    expect(snowCm(1, -10)).toBeGreaterThan(snowCm(1, -1));
  });
});

describe('depthWaterMm (#234)', () => {
  it('turns a depth at a density back into water: 30 cm of old snow at 300 kg/m³ is 90 mm', () => {
    expect(depthWaterMm(30, 300)).toBe(90);
    expect(depthWaterMm(0, 300)).toBe(0);
    // The way there and back agree: the water of 10 cm at a fresh density is 10 cm again.
    expect(snowCm(depthWaterMm(10, freshDensity(-10)), -10)).toBeCloseTo(10);
  });
});

describe('modelSnowCm and blendedSnowCm', () => {
  // Two models pulling apart: ICON-D2 wet near 0 °C, ECMWF dry and cold.
  const series: SpotSeries = {
    id: 'a',
    times,
    values: {
      icon_d2: { snowfall_water_equivalent: [2, 2], temperature_2m: [-1, -1] },
      ecmwf_ifs: { snowfall_water_equivalent: [0.2, 0.2], temperature_2m: [-12, -12] },
    },
  };
  const blendedC = blend(series, 'temperature_2m', DEFAULT_SCORING);

  it('converts each model at its own temperature', () => {
    expect(modelSnowCm(series, 'icon_d2', blendedC)).toEqual([snowCm(2, -1), snowCm(2, -1)]);
    expect(modelSnowCm(series, 'ecmwf_ifs', blendedC)).toEqual([snowCm(0.2, -12), snowCm(0.2, -12)]);
  });

  it('keeps the blend between the models’ own cm, as converting the blended water at the blended temperature didn’t (#195 review)', () => {
    const [cm] = blendedSnowCm(series, DEFAULT_SCORING);
    const own = [snowCm(2, -1), snowCm(0.2, -12)];
    expect(cm).toBeGreaterThanOrEqual(Math.min(...own));
    expect(cm).toBeLessThanOrEqual(Math.max(...own));
    // The old way would have landed above both: the wet model's water at the cold blended temperature.
    const water = blend(series, 'snowfall_water_equivalent', DEFAULT_SCORING)[0]!;
    expect(snowCm(water, blendedC[0]!)).toBeGreaterThan(Math.max(...own));
  });

  it('weighs each model as the snow water’s blend does (ICON-D2 counts twice)', () => {
    const [cm] = blendedSnowCm(series, DEFAULT_SCORING);
    expect(cm).toBeCloseTo((2 * snowCm(2, -1) + snowCm(0.2, -12)) / 3);
  });

  it('uses the blended temperature for a model without one, and leaves out an hour with no temperature at all', () => {
    const noTemp: SpotSeries = { id: 'a', times, values: { icon_d2: { snowfall_water_equivalent: [1, 1] }, ecmwf_ifs: { temperature_2m: [-6, null] } } };
    const c = blend(noTemp, 'temperature_2m', DEFAULT_SCORING);
    // Hour 0 borrows ECMWF's −6 °C; hour 1 has no temperature anywhere: not counted (the parse step names that gap).
    expect(modelSnowCm(noTemp, 'icon_d2', c)).toEqual([snowCm(1, -6), null]);
    expect(blendedSnowCm(noTemp, DEFAULT_SCORING)).toEqual([snowCm(1, -6), null]);
  });
});
