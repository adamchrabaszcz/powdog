// The hour-by-hour pass: snow in, melt out, and the events the summary needs later
// (when a crust formed, when it last rained on snow, when it last thawed, which values were missing).

import { depthWaterMm, layerDensity } from '../snow-cm.ts';
import type { SnowpackSettings } from './settings.ts';
import { settledDepthCm } from './summary.ts';
import { sunOnSlope, sunPosition, sunWarmingC } from './sun.ts';
import type { Anchor, Gaps, Layer, Slope, WeatherHour } from './types.ts';

export interface Walk {
  /** Layers still on the ground, oldest first. */
  layers: Layer[];
  /** Hour the latest crust formed, or null (also cleared when the snow melts out). */
  crustHour: number | null;
  lastRainOnSnowHour: number | null;
  lastThawHour: number | null;
  gaps: Gaps;
}

interface State extends Walk {
  thawRun: number;
  thawedSinceFreeze: boolean;
}

const totalSwe = (layers: Layer[]) => layers.reduce((sum, l) => sum + l.swe, 0);

/**
 * Without a slope, no sun is added: the model as it was before #68. With an `anchor` (#234), the snow on the
 * ground starts again from a measured depth at its hour (`anchorTo`), then the hours run on as before.
 */
export function walk(hours: WeatherHour[], s: SnowpackSettings, slope?: Slope, anchor?: Anchor): Walk {
  const state: State = {
    layers: [],
    crustHour: null,
    lastRainOnSnowHour: null,
    lastThawHour: null,
    gaps: { temperature: 0, snowfall: 0, rain: 0, wind: 0, cloud: 0 },
    thawRun: 0,
    thawedSinceFreeze: false,
  };
  hours.forEach((h, i) => {
    if (anchor && i === anchor.hour) anchorTo(state, anchor.depthCm, i, s);
    step(state, h, i, s, slope);
  });
  const { thawRun: _r, thawedSinceFreeze: _t, ...result } = state;
  return result;
}

/**
 * A measured depth at hour `i`, before its weather (#234, ADR 0017). The layers still fresh then (within
 * `freshHours`) stay as they are, so the new snow, its quality and the wind on it still count; everything
 * under them becomes one old layer, the measured depth less theirs (never below 0), as water at the old
 * snow's density (`depthWaterMm`, the one conversion) and so fully settled. It's old snow: it never counts as
 * new, nor as fallen on a crust. The crust, thaw and rain-on-snow hours stay what the walk had.
 */
export function anchorTo(state: Pick<Walk, 'layers'>, depthCm: number, i: number, s: SnowpackSettings): void {
  const fresh = state.layers.filter((l) => i - l.hour <= s.freshHours);
  const oldCm = Math.max(0, depthCm - settledDepthCm(fresh, i, s));
  const old: Layer[] = oldCm > 0 ? [{ swe: depthWaterMm(oldCm, s.oldSnowDensity), density: s.oldSnowDensity, hour: -Infinity, sunAgeHours: 0 }] : [];
  state.layers = [...old, ...fresh];
}

function step(state: State, h: WeatherHour, i: number, s: SnowpackSettings, slope: Slope | undefined): void {
  countGaps(state.gaps, h);
  const t = h.temperatureC;
  if (t === null) return; // skipped, never guessed
  addSnow(state, h.snowWaterMm ?? 0, t, i, s, h.snowCm);
  const rain = h.rainMm ?? 0;
  if (rain > 0 && rain >= s.rainOnSnowMinMm && totalSwe(state.layers) > 0) state.lastRainOnSnowHour = i;
  // The snow surface: the air plus what the sun adds on this slope. New snow's density stays the air's.
  const sun = slope ? sunOn(state.gaps, h, slope, s) : 0;
  for (const l of state.layers) l.sunAgeHours += sun * s.sunSettlingHoursPerC;
  const surface = t + sun;
  if (surface > 0) thaw(state, surface, i, s);
  else freeze(state, surface, i, s);
}

/**
 * The sun's warming on the slope this hour, °C, at the middle of the hour. A daylight hour without cloud
 * cover adds none and is counted in `gaps.cloud`: never guessed sunny.
 */
export function sunOn(gaps: Gaps, h: WeatherHour, slope: Slope, s: SnowpackSettings): number {
  const sun = sunPosition(Date.parse(h.time) + 1_800_000, slope.lat, slope.lon);
  if (sun.elevationDeg <= 0) return 0;
  if (h.cloudPct === null || h.cloudPct === undefined) {
    gaps.cloud++;
    return 0;
  }
  return sunWarmingC(sunOnSlope(sun, slope.exposure, s.slopeDeg), h.cloudPct, s.sunWarmingMaxC);
}

/** Counts each missing hour once: an hour without a temperature is skipped and counted only there. */
export function countGaps(gaps: Gaps, h: WeatherHour): void {
  if (h.temperatureC === null) {
    gaps.temperature++;
    return;
  }
  if (h.snowWaterMm === null) gaps.snowfall++;
  if (h.rainMm === null) gaps.rain++;
  if (h.windKmh === null) gaps.wind++;
}

/**
 * A new layer from the hour's snow water. The water is what the model forecasts; the depth follows from
 * the one conversion (`snow-cm.ts`, #193): the hour's cm when the caller blended the models' own (`cm`),
 * else the water at this temperature. The layer's density is what that depth makes of the water.
 */
export function addSnow(state: Pick<Walk, 'layers'>, waterMm: number, t: number, i: number, s: SnowpackSettings, cm?: number | null): void {
  if (waterMm <= 0) return;
  state.layers.push({ swe: waterMm, density: layerDensity(waterMm, t, cm, s), hour: i, sunAgeHours: 0 });
}

/** Melts from the top down. */
export function melt(layers: Layer[], t: number, s: SnowpackSettings): void {
  let left = s.meltMmPerDegreeHour * t;
  while (left > 0 && layers.length > 0) {
    const top = layers[layers.length - 1]!;
    const take = Math.min(top.swe, left);
    top.swe -= take;
    left -= take;
    if (top.swe <= 1e-9) layers.pop();
  }
}

function thaw(state: State, t: number, i: number, s: SnowpackSettings): void {
  state.lastThawHour = i;
  state.thawRun++;
  // A thaw only makes a crust where there's snow to thaw.
  if (state.thawRun >= s.thawHoursForCrust && totalSwe(state.layers) > 0) state.thawedSinceFreeze = true;
  melt(state.layers, t, s);
  if (state.layers.length === 0) {
    // Melted out: any crust melted with it.
    state.crustHour = null;
    state.thawedSinceFreeze = false;
  }
}

function freeze(state: State, t: number, i: number, s: SnowpackSettings): void {
  state.thawRun = 0;
  if (state.thawedSinceFreeze && t <= s.refreezeC && totalSwe(state.layers) > 0) {
    state.crustHour = i;
    state.thawedSinceFreeze = false;
  }
}
