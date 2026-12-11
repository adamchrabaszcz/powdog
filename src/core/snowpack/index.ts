// Snowpack model (ADR 0005): rebuilt from scratch from hourly weather at a spot's summit.
// Deliberately simple and explainable: snow in, melt out, and flags for the things that make
// new snow good or bad (a crust under it, rain on it, wind over it).
//
// A short pipeline (ADR 0011): walk the hours (walk.ts), then summarise (summary.ts), with the
// tunable rules in settings.ts.

import { DEFAULT_SNOWPACK, type SnowpackSettings } from './settings.ts';
import { summarise } from './summary.ts';
import type { Anchor, Slope, Snowpack, WeatherHour } from './types.ts';
import { walk } from './walk.ts';

export { DEFAULT_SNOWPACK, freshDensity, qualityOf, settledDensity } from './settings.ts';
export type { SnowpackSettings } from './settings.ts';
export { SURFACES } from './types.ts';
export type { Anchor, Gaps, Quality, Slope, Snowpack, Surface, WeatherHour } from './types.ts';

/**
 * Builds the snowpack at the end of `hours` (oldest first). With a `slope`, the sun on it warms the
 * surface (#68); without one, no sun. With an `anchor` (#234, ADR 0017), the snow on the ground starts
 * again from a measured depth at its hour and runs forward from there; one outside the hours is ignored.
 * Override any setting to tune or test.
 */
export function buildSnowpack(hours: WeatherHour[], overrides: Partial<SnowpackSettings> = {}, slope?: Slope, anchor?: Anchor): Snowpack {
  const s = { ...DEFAULT_SNOWPACK, ...overrides };
  return summarise(walk(hours, s, slope, anchor), hours, s);
}
