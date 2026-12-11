// Shapes shared by the snowpack steps. Units: cm, °C, mm, km/h.

import type { Exposure } from '../spots.ts';

export interface WeatherHour {
  /** Hour start, ISO 8601 UTC. */
  time: string;
  temperatureC: number | null;
  /** New snow in this hour as water, mm; the snowpack works out its depth from the density (#46). */
  snowWaterMm: number | null;
  /**
   * The same snow as fresh depth, cm, when the models were blended: each model's own cm at its own
   * temperature (`blendedSnowCm`, #193). Absent: the snowpack converts the water at the hour's temperature.
   */
  snowCm?: number | null;
  /** Liquid rain in this hour, mm. */
  rainMm: number | null;
  windKmh: number | null;
  /** Cloud cover, %; only read when the snowpack is built for a slope, for the sun on it (#68). */
  cloudPct?: number | null;
}

/** The slope a snowpack is built for (#68): where it is, for the sun's position, and which way it faces. */
export interface Slope {
  lat: number;
  lon: number;
  exposure: Exposure;
}

/**
 * A measured depth the snowpack starts again from (#234, ADR 0017): at hour index `hour`, before that hour's
 * weather, the snow on the ground is `depthCm`. An hour outside the walk's hours is ignored.
 */
export interface Anchor {
  hour: number;
  depthCm: number;
}

export const SURFACES = ['none', 'powder', 'wind-packed', 'crust', 'wet', 'old'] as const;
export type Surface = (typeof SURFACES)[number];
export type Quality = 'light' | 'medium' | 'heavy';

/**
 * Hours without a value, per input; each hour is counted at most once, so the counts add up.
 * Never guessed: a gap is reported, not read as a dry or calm hour.
 */
export interface Gaps {
  /** Hours with no temperature: skipped entirely, and counted only here even if other values are missing too. */
  temperature: number;
  /** Hours that do have a temperature but miss this value: they add no snow, rain or wind. */
  snowfall: number;
  rain: number;
  wind: number;
  /** Daylight hours without cloud cover when built for a slope: no sun is added for them. */
  cloud: number;
}

export interface Snowpack {
  /**
   * Estimated total depth now, cm, **settled**: every layer at its density for its age.
   * It can be less than the new snow below, because fresh snow settles within days.
   */
  depthCm: number;
  /** New snow in the last 24 h, cm, **as it fell** (before settling), the way snowfall is usually reported. */
  newSnow24hCm: number;
  /** New snow in the last 72 h, cm, **as it fell** (before settling). */
  newSnow72hCm: number;
  /** How light the new snow of the last 72 h is; null when there is none. */
  newSnowQuality: Quality | null;
  surface: Surface;
  flags: {
    /** A thaw followed by a freeze left a crust that is still near the surface. */
    crust: boolean;
    /** Enough snow fell on that crust to load it: poor bonding, an avalanche warning sign. */
    newSnowOnCrust: boolean;
    /** Rain fell on the snow in the fresh window. */
    rainOnSnow: boolean;
    /** Strong wind during or after the fresh snowfall. */
    windPacked: boolean;
  };
  gaps: Gaps;
}

/** One snowfall, kept as water so melt and settling are simple. */
export interface Layer {
  /** Water equivalent, mm. */
  swe: number;
  /** Density as it fell, kg/m³. */
  density: number;
  /** Index of the hour it fell. */
  hour: number;
  /** Extra hours of settling from sun on it (#68), on top of its age. */
  sunAgeHours: number;
}
