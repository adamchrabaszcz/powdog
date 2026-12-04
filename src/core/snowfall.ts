// How much snow falls per spot and local day (#84): the run carries it so the Worker can warn before a big
// snowfall. Plain TypeScript, no I/O.

import type { Model, SpotSeries } from './open-meteo.ts';
import { withOurSplit, withSnowWater } from './picks/days.ts';
import { DEFAULT_SCORING, type LocalHour, type ScoringSettings, blend, localise, withStandIns } from './scoring/index.ts';
import { OPEN_METEO_SNOW_CM_PER_MM } from './units.ts';

/** One spot's new snow on one local day, cm: the models blended, and each model that covers the whole day. */
export interface DaySnow {
  cm: number;
  byModel: Partial<Record<Model, number>>;
}

/** spot id → local date (YYYY-MM-DD) → snow. */
export type SnowSummary = Record<string, Record<string, DaySnow>>;

/** Open-Meteo's own snow-water-to-cm ratio, so these numbers read like its snowfall. */
const toCm = (mm: number) => Math.round(mm * OPEN_METEO_SNOW_CM_PER_MM * 10) / 10;

/**
 * New snow per local day for `dates`. A model counts for a day only when it has every hour of it (ICON-D2
 * stops early): a half-covered day would look like less snow, not less certainty. The blend has the
 * stand-ins applied (#114), so ICON-D2 and ICON-EU never both count; each model's own total is without
 * them. Both come after our rain/snow split (#122).
 */
export function daySnow(series: SpotSeries, dates: string[], s: ScoringSettings = DEFAULT_SCORING, local: LocalHour[] = localise(series.times, s)): Record<string, DaySnow> {
  const water = withOurSplit(withSnowWater(series), s);
  const blended = blend(withStandIns(water, s), 'snowfall_water_equivalent', s);
  const out: Record<string, DaySnow> = {};
  for (const date of dates) {
    const hours = local.flatMap((h, i) => (h.date === date ? [i] : []));
    if (hours.length === 0) continue;
    const byModel: Partial<Record<Model, number>> = {};
    for (const [model, v] of Object.entries(water.values) as [Model, (typeof water.values)[Model]][]) {
      const col = v?.snowfall_water_equivalent;
      if (col && hours.every((i) => typeof col[i] === 'number')) byModel[model] = toCm(hours.reduce((n, i) => n + (col[i] as number), 0));
    }
    out[date] = { cm: toCm(hours.reduce((n, i) => n + (blended[i] ?? 0), 0)), byModel };
  }
  return out;
}
