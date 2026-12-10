// The snow at a spot's base (#231, ADR 0016): the top's weather moved down to the base's height, and how
// far down the top's new snow falls. Shown as approximate; scores don't read it. Plain TypeScript, no I/O.

import type { Model, SpotSeries } from '../open-meteo.ts';
import { DEFAULT_SCORING, type LocalHour, type ScoringSettings } from '../scoring/index.ts';

/** The median of some numbers; the caller makes sure there is at least one. */
export const median = (xs: number[]) => {
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
};

/** "Snow falls down to" is rounded to this, m: the freezing level is a rough line, not a survey. */
const SNOW_FROM_STEP_M = 50;

/**
 * The top's series as the base's (ADR 0016): the same models and precipitation (the top's cell), every
 * model's temperature raised by `base.lapseRateCPer100m` for each 100 m from `topM` down to `baseM`, and the
 * base's height, so our split runs there. A missing temperature stays missing.
 */
export function baseSeries(raw: SpotSeries, topM: number, baseM: number, s: ScoringSettings = DEFAULT_SCORING): SpotSeries {
  const warmer = (s.base.lapseRateCPer100m * (topM - baseM)) / 100;
  const values = Object.fromEntries(
    Object.entries(raw.values).map(([model, v]) => {
      const t = v?.temperature_2m;
      return [model, t ? { ...v, temperature_2m: t.map((c) => (typeof c === 'number' ? c + warmer : c)) } : v];
    }),
  );
  return { ...raw, elevationM: baseM, values };
}

/** The models' median freezing level at hour `i`, m, as our split takes it; null where none has one. */
export function freezingLevelAt(series: SpotSeries, i: number): number | null {
  const levels = (Object.keys(series.values) as Model[]).flatMap((m) => {
    const fl = series.values[m]?.freezing_level_height?.[i];
    return typeof fl === 'number' ? [fl] : [];
  });
  return levels.length ? median(levels) : null;
}

/**
 * How far down the top's new snow falls on a local date, m (ADR 0016): over the day's hours where the top's
 * blended snow water (`snowWaterMm`) reaches `snowingMm`, the median of each hour's freezing level (`freezingLevelAt`
 * on the top's `series`), minus `split.freezingLevelMarginM` (the line our split uses), rounded to 50 m, then kept
 * between `baseM` and `topM`. Undefined without a snowing hour, or without any freezing level in them.
 */
export function snowFromM(
  series: SpotSeries,
  snowWaterMm: (number | null)[],
  local: LocalHour[],
  date: string,
  heights: { baseM: number; topM: number },
  snowingMm: number,
  s: ScoringSettings = DEFAULT_SCORING,
): number | undefined {
  const levels = local.flatMap((h, i) => {
    if (h.date !== date || (snowWaterMm[i] ?? 0) < snowingMm) return [];
    const fl = freezingLevelAt(series, i);
    return fl === null ? [] : [fl];
  });
  if (!levels.length) return undefined;
  // Rounded first, then kept between base and top, so it never lands outside them.
  const line = Math.round((median(levels) - s.split.freezingLevelMarginM) / SNOW_FROM_STEP_M) * SNOW_FROM_STEP_M;
  return Math.min(heights.topM, Math.max(heights.baseM, line));
}
