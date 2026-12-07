// How much snow falls per spot and local day (#84): the run carries it so the Worker can warn before a big
// snowfall. Plain TypeScript, no I/O.

import type { Model, SpotSeries } from './open-meteo.ts';
import { withOurSplit, withSnowWater } from './picks/days.ts';
import { localDate } from './labels.ts';
import { DEFAULT_SCORING, type LocalHour, type ScoringSettings, blend, localise, withStandIns } from './scoring/index.ts';
import { blendedSnowCm, modelSnowCm } from './snow-cm.ts';

/** One spot's new snow on one local day, cm: the models blended, and each model that covers the whole day. */
export interface DaySnow {
  cm: number;
  byModel: Partial<Record<Model, number>>;
}

/** spot id → local date (YYYY-MM-DD) → snow. */
export type SnowSummary = Record<string, Record<string, DaySnow>>;

const round = (cm: number) => Math.round(cm * 10) / 10;

/** The models' snow per hour, cm, as `daySnow` blends it: our split, the stand-ins, the one conversion. */
const blendedHours = (series: SpotSeries, s: ScoringSettings) => blendedSnowCm(withStandIns(withOurSplit(withSnowWater(series), s), s), s);

/**
 * The models' snow today up to the hour `now` is in, cm, as `daySnow` counts today: what no ensemble run
 * can differ on, added to each run's snow still to come so day 1 covers the whole day, as its bar does (#192 review).
 */
export function snowSoFarTodayCm(series: SpotSeries, now: number, s: ScoringSettings = DEFAULT_SCORING, local: LocalHour[] = localise(series.times, s)): number {
  const today = localDate(now, s.daytime.timeZone);
  const hour = Math.floor(now / 3_600_000) * 3_600_000;
  const cm = blendedHours(series, s);
  return round(local.reduce((n, h, i) => (h.date === today && Date.parse(series.times[i]!) < hour ? n + (cm[i] ?? 0) : n), 0));
}

/**
 * New snow per local day for `dates`, cm, through the one conversion (`snow-cm.ts`, #193): each model at
 * its own temperature, and the blend of those, so the blend stays between the models' own figures. A model
 * counts for a day only when it has every hour of it (ICON-D2 stops early): a half-covered day would look
 * like less snow, not less certainty. The blend has the stand-ins applied (#114), so ICON-D2 and ICON-EU
 * never both count; each model's own total is without them. Both come after our rain/snow split (#122).
 */
export function daySnow(series: SpotSeries, dates: string[], s: ScoringSettings = DEFAULT_SCORING, local: LocalHour[] = localise(series.times, s)): Record<string, DaySnow> {
  const water = withOurSplit(withSnowWater(series), s);
  const standIn = withStandIns(water, s);
  // One pass: the same split and stand-ins as `blendedHours`, already built here for the per-model totals.
  const blended = blendedSnowCm(standIn, s);
  // The temperature a model without one borrows: the same blend, stand-ins applied, as `blendedSnowCm`'s.
  const blendedC = blend(standIn, 'temperature_2m', s);
  const out: Record<string, DaySnow> = {};
  for (const date of dates) {
    const hours = local.flatMap((h, i) => (h.date === date ? [i] : []));
    if (hours.length === 0) continue;
    const byModel: Partial<Record<Model, number>> = {};
    for (const model of Object.keys(water.values) as Model[]) {
      const cm = modelSnowCm(water, model, blendedC);
      if (hours.every((i) => typeof cm[i] === 'number')) byModel[model] = round(hours.reduce((n, i) => n + cm[i]!, 0));
    }
    out[date] = { cm: round(hours.reduce((n, i) => n + (blended[i] ?? 0), 0)), byModel };
  }
  return out;
}
