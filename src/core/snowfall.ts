// How much snow falls per spot and local day (#84): the run carries it so the Worker can warn before a big
// snowfall. Plain TypeScript, no I/O.

import type { Model, SpotSeries } from './open-meteo.ts';
import { withOurSplit, withSnowWater } from './picks/days.ts';
import { DEFAULT_SCORING, type LocalHour, type ScoringSettings, blend, localise, withStandIns } from './scoring/index.ts';
import { freshDensity } from './snowpack/settings.ts';

/** One spot's new snow on one local day, cm: the models blended, and each model that covers the whole day. */
export interface DaySnow {
  cm: number;
  byModel: Partial<Record<Model, number>>;
}

/** spot id → local date (YYYY-MM-DD) → snow. */
export type SnowSummary = Record<string, Record<string, DaySnow>>;

const round = (cm: number) => Math.round(cm * 10) / 10;

/**
 * An hour's new snow, cm: its snow water at the fresh density of its temperature (#193), the one scale the
 * snowpack, scores and plan ahead use. Without a temperature, the blend's.
 */
const hourCm = (waterMm: number, tempC: number | null | undefined, blendedC: number | null | undefined) => {
  const t = typeof tempC === 'number' ? tempC : blendedC;
  return typeof t === 'number' ? (waterMm * 100) / freshDensity(t) : 0;
};

/**
 * New snow per local day for `dates`, cm at our fresh density (#193). A model counts for a day only when it
 * has every hour of it (ICON-D2 stops early): a half-covered day would look like less snow, not less
 * certainty. The blend has the stand-ins applied (#114), so ICON-D2 and ICON-EU never both count, at the
 * blended temperature; each model's own total is without them, at its own temperature. Both come after
 * our rain/snow split (#122).
 */
export function daySnow(series: SpotSeries, dates: string[], s: ScoringSettings = DEFAULT_SCORING, local: LocalHour[] = localise(series.times, s)): Record<string, DaySnow> {
  const water = withOurSplit(withSnowWater(series), s);
  const standIn = withStandIns(water, s);
  const blended = blend(standIn, 'snowfall_water_equivalent', s);
  const blendedC = blend(standIn, 'temperature_2m', s);
  const out: Record<string, DaySnow> = {};
  for (const date of dates) {
    const hours = local.flatMap((h, i) => (h.date === date ? [i] : []));
    if (hours.length === 0) continue;
    const byModel: Partial<Record<Model, number>> = {};
    for (const [model, v] of Object.entries(water.values) as [Model, (typeof water.values)[Model]][]) {
      const col = v?.snowfall_water_equivalent;
      const temp = v?.temperature_2m;
      if (col && hours.every((i) => typeof col[i] === 'number')) byModel[model] = round(hours.reduce((n, i) => n + hourCm(col[i] as number, temp?.[i], blendedC[i]), 0));
    }
    out[date] = { cm: round(hours.reduce((n, i) => n + (typeof blended[i] === 'number' ? hourCm(blended[i]!, blendedC[i], null) : 0), 0)), byModel };
  }
  return out;
}
