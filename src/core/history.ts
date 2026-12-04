// The lean forecast row kept per spot and run (ADR 0005, #76): what checking forecasts against what
// really happened needs, not the raw response. Plain TypeScript, no I/O; the collector compresses it.

import type { Model, SpotSeries, Variable } from './open-meteo.ts';

/**
 * Snow (as water), temperature, wind, cloud and each model's own snow depth. The freezing level (ADR 0005)
 * and precipitation are fetched for our rain/snow split (#122) but not kept; snow depth is what the
 * mid-winter check (#50) compares.
 */
export const HISTORY_VARIABLES = ['snowfall_water_equivalent', 'temperature_2m', 'wind_speed_10m', 'cloud_cover', 'snow_depth'] as const satisfies readonly Variable[];

export interface HistoryData {
  /** Row format, for reading old rows after it changes. */
  v: 1;
  /** First hour (UTC), then one value per hour. */
  from: string;
  hours: number;
  /** values[model][variable][hour], rounded to 2 decimals; null where the model has no value. */
  values: Partial<Record<Model, Partial<Record<(typeof HISTORY_VARIABLES)[number], (number | null)[]>>>>;
}

const round = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);

/** The forecast hours from `from` on (the past days the snowpack needs aren't a forecast), every model. */
export function historyRow(series: SpotSeries, from: string): HistoryData {
  // As times, not text: Open-Meteo writes hours without seconds ("…T00:00Z").
  const start = series.times.findIndex((t) => Date.parse(t) >= Date.parse(from));
  const first = start === -1 ? series.times.length : start;
  const values: HistoryData['values'] = {};
  for (const [model, byVar] of Object.entries(series.values) as [Model, Partial<Record<Variable, (number | null)[]>>][]) {
    values[model] = Object.fromEntries(HISTORY_VARIABLES.filter((v) => byVar[v]).map((v) => [v, byVar[v]!.slice(first).map(round)]));
  }
  return { v: 1, from: series.times[first] ?? from, hours: series.times.length - first, values };
}
