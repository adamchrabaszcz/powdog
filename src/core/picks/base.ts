// The snow at a spot's base (#231, ADR 0016): the top's weather moved down to the base's height, and how
// far down the top's new snow falls. Shown as approximate; scores don't read it. Plain TypeScript, no I/O.

import type { Model, Parsed, SpotSeries } from '../open-meteo.ts';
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
 * The top's series as the base's (ADR 0016): the same models and precipitation (the top's cell), and the
 * base's height, so our split runs there. Each model's temperature is its own at the spot's base point where
 * the run has it (`baseTemperature`, #236: valleys keep their cold air, which no fixed rate sees), otherwise
 * the top's raised by `base.lapseRateCPer100m` for each 100 m from `topM` down to `baseM`, hour by hour. A
 * temperature missing both ways stays missing.
 */
export function baseSeries(raw: SpotSeries, topM: number, baseM: number, s: ScoringSettings = DEFAULT_SCORING): SpotSeries {
  const warmer = (s.base.lapseRateCPer100m * (topM - baseM)) / 100;
  const values = Object.fromEntries(
    Object.entries(raw.values).map(([model, v]) => {
      const t = v?.temperature_2m;
      const own = raw.baseTemperature?.[model as Model];
      if (!t && !own) return [model, v];
      const hours = (t ?? own)!.map((_, i) => {
        const b = own?.[i];
        if (typeof b === 'number') return b;
        const c = t?.[i];
        return typeof c === 'number' ? c + warmer : null;
      });
      return [model, { ...v, temperature_2m: hours }];
    }),
  );
  return { ...raw, elevationM: baseM, values };
}

/**
 * The bottom's temperatures (#236) onto the top's series: `base` holds one series per spot with a base point,
 * asked at the base, temperature only (`basePointQuery`). A spot whose hours differ gets none, with a problem
 * line, and keeps the top's moved down; a spot without a base point is left as it is.
 */
export function withBaseTemperatures(main: Parsed<SpotSeries>, base: Parsed<SpotSeries>): Parsed<SpotSeries> {
  const problems = [...main.problems, ...base.problems];
  const byId = new Map(base.series.map((x) => [x.id, x]));
  const series = main.series.map((x) => {
    const b = byId.get(x.id);
    if (!b) return x;
    if (b.times.length !== x.times.length || b.times[0] !== x.times[0]) {
      problems.push(`${x.id}: the base point's hours (${b.times[0]}, ${b.times.length}) differ from the top's (${x.times[0]}, ${x.times.length}); the top's temperature moved down instead`);
      return x;
    }
    const baseTemperature = Object.fromEntries(Object.entries(b.values).flatMap(([m, v]) => (v?.temperature_2m ? [[m, v.temperature_2m]] : [])));
    return { ...x, baseTemperature };
  });
  return { series, problems, coverage: [...main.coverage, ...base.coverage] };
}

/** The models' median freezing level at hour `i`, m, as our split takes it; null where none has one. */
export function freezingLevelAt(series: SpotSeries, i: number): number | null {
  const levels = (Object.keys(series.values) as Model[]).flatMap((m) => {
    const fl = series.values[m]?.freezing_level_height?.[i];
    return typeof fl === 'number' ? [fl] : [];
  });
  return levels.length ? median(levels) : null;
}

/** The models' median temperature at hour `i`, °C; null where none has one. */
const temperatureAt = (series: SpotSeries, i: number): number | null => {
  const ts = (Object.keys(series.values) as Model[]).flatMap((m) => {
    const t = series.values[m]?.temperature_2m?.[i];
    return typeof t === 'number' ? [t] : [];
  });
  return ts.length ? median(ts) : null;
};

/** The models' median temperature at the base point at hour `i` (#236), °C; null where there's none. */
const baseTemperatureAt = (series: SpotSeries, i: number): number | null => {
  const ts = Object.values(series.baseTemperature ?? {}).flatMap((v) => (typeof v?.[i] === 'number' ? [v[i]] : []));
  return ts.length ? median(ts) : null;
};

/**
 * Where the air warms past `split.snowBelowC` going down from the top, m, at hour `i`: on the line between the
 * top's temperature and the base point's where there is one (#236), else at `base.lapseRateCPer100m`. A base
 * still below the threshold: snow all the way down, as far as the air goes (-Infinity); no temperature at the
 * top: -Infinity too, the freezing level decides alone.
 */
function warmFromM(series: SpotSeries, i: number, heights: { baseM: number; topM: number }, s: ScoringSettings): number {
  const top = temperatureAt(series, i);
  if (top === null) return -Infinity;
  const base = baseTemperatureAt(series, i);
  const ratePer100m = base === null ? s.base.lapseRateCPer100m : ((base - top) / (heights.topM - heights.baseM)) * 100;
  if (base !== null && base < s.split.snowBelowC) return -Infinity;
  if (top >= s.split.snowBelowC) return heights.topM;
  return heights.topM - ((s.split.snowBelowC - top) / ratePer100m) * 100;
}

/**
 * How far down the top's new snow falls on a local date, m (ADR 0016): over the day's hours where the top's
 * blended snow water (`snowWaterMm`) reaches `snowingMm`, the line our split draws that hour, then their median,
 * rounded to 50 m, kept between `baseM` and `topM`. The split asks two things (#243): the freezing level less
 * `split.freezingLevelMarginM`, and the air below `split.snowBelowC` (`warmFromM`: between the top's and the
 * base point's temperature, #236, else the top's warming at `base.lapseRateCPer100m`); the line is the higher of
 * the two, so it never says snow where the bottom's own split says rain. Undefined without a snowing hour, or
 * without any freezing level in them.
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
  const lines = local.flatMap((h, i) => {
    if (h.date !== date || (snowWaterMm[i] ?? 0) < snowingMm) return [];
    const fl = freezingLevelAt(series, i);
    if (fl === null) return [];
    return [Math.max(fl - s.split.freezingLevelMarginM, warmFromM(series, i, heights, s))];
  });
  if (!lines.length) return undefined;
  // Rounded first, then kept between base and top, so it never lands outside them.
  const line = Math.round(median(lines) / SNOW_FROM_STEP_M) * SNOW_FROM_STEP_M;
  return Math.min(heights.topM, Math.max(heights.baseM, line));
}
