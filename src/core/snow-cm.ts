// Snow water to fresh snow, cm: the one place it's done (#193). Everything that turns snow water into
// depth comes here: the snowfall summary, the day icons, the snowpack, plan ahead and the short-range
// runs with their agreement check (#102). Our fresh density by temperature (#46, the snowpack's table); a guard
// test keeps the density table and fixed ratios out of every other file. Plain TypeScript, no I/O.

import type { Model, SpotSeries } from './open-meteo.ts';
import { blend } from './scoring/day.ts';
import type { ScoringSettings } from './scoring/settings.ts';
import { DEFAULT_SNOWPACK, type SnowpackSettings, freshDensity } from './snowpack/settings.ts';

type Values = (number | null)[];

/** One hour's snow water as fresh snow at its temperature, cm. */
export const snowCm = (waterMm: number, tempC: number, sp: SnowpackSettings = DEFAULT_SNOWPACK) => (waterMm * 100) / freshDensity(tempC, sp);

/**
 * A new snow layer's density, kg/m³, for the snowpack: what the hour's blended cm (`blendedSnowCm`) makes of
 * its water, or the fresh density at its temperature where there's no blended cm.
 */
export const layerDensity = (waterMm: number, tempC: number, cm?: number | null, sp: SnowpackSettings = DEFAULT_SNOWPACK) =>
  typeof cm === 'number' && cm > 0 ? (waterMm * 100) / cm : freshDensity(tempC, sp);

/**
 * The other way round (#234, ADR 0017): a depth of snow at a density as water, mm. A station's measured depth
 * becomes the snowpack's old layer here, at the old snow's density.
 */
export const depthWaterMm = (depthCm: number, density: number) => (depthCm * density) / 100;

/**
 * One model's snow per hour, cm, at its own temperature, or the blended temperature where it has none;
 * null where it has no snow water, or no temperature at all (the parse step names that gap as a problem).
 */
export function modelSnowCm(series: SpotSeries, model: Model, blendedC: Values, sp: SnowpackSettings = DEFAULT_SNOWPACK): Values {
  const water = series.values[model]?.snowfall_water_equivalent ?? [];
  const temp = series.values[model]?.temperature_2m;
  return series.times.map((_, i) => {
    const w = water[i];
    const t = typeof temp?.[i] === 'number' ? temp[i] : blendedC[i];
    return typeof w === 'number' && typeof t === 'number' ? snowCm(w, t, sp) : null;
  });
}

/**
 * Per hour, the models' snow in cm: each model's own (`modelSnowCm`), then blended with the snow water's
 * weights. As the density depends on the temperature, converting first keeps the blend between the
 * models' own figures: blending water and temperature first could land above them all (#195 review).
 * Pass the series after our split and the stand-ins, as for the water's blend.
 */
export function blendedSnowCm(series: SpotSeries, s: ScoringSettings, sp: SnowpackSettings = DEFAULT_SNOWPACK): Values {
  const blendedC = blend(series, 'temperature_2m', s);
  const values = Object.fromEntries(
    (Object.keys(series.values) as Model[]).map((m) => [m, { snowfall_water_equivalent: modelSnowCm(series, m, blendedC, sp) }]),
  );
  // The cm in the water's place, so the blend weighs each model as it weighs its water.
  return blend({ ...series, values }, 'snowfall_water_equivalent', s);
}
