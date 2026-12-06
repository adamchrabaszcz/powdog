// Turning hourly, per-model Open-Meteo series into what scoring reads for one local day:
// models blended (rule 3, weighted per variable since #39), daytime window in local time (rule 2), and the models' spread on
// the snow the score counts. Local times are worked out once per series and reused for every day.

import type { Model, SpotSeries, Variable } from '../open-meteo.ts';
import { freshDensity } from '../snowpack/settings.ts';
import type { ScoringSettings } from './settings.ts';
import type { DaytimeWeather, DogWindow } from './types.ts';

type Values = (number | null)[];

export interface LocalHour {
  date: string;
  hour: number;
  weekday: number;
}

// Building an Intl.DateTimeFormat is slow (tens of µs); one per time zone is plenty.
const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23', weekday: 'short',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Local date (YYYY-MM-DD), hour and weekday of a UTC instant in the given time zone. */
export function localTime(isoUtc: string, timeZone: string): LocalHour {
  const parts = formatter(timeZone).formatToParts(new Date(isoUtc));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')), weekday: WEEKDAYS.indexOf(get('weekday')) };
}

/** Local times for a whole series, once; pass the result to the other functions here. */
export const localise = (times: string[], s: ScoringSettings): LocalHour[] => times.map((t) => localTime(t, s.daytime.timeZone));

/** The variable's series from every model that has it. */
function modelSeries(series: SpotSeries, variable: Variable): Values[] {
  return (Object.keys(series.values) as Model[]).map((m) => series.values[m]?.[variable]).filter((v): v is Values => !!v);
}

/**
 * The series scoring reads, with each stand-in (#114, `s.standIns`) kept only where the model it
 * stands in for has nothing: per hour for the weather, and for snow depth only at a spot where that
 * model has no depth at all (inside ICON-D2's area its last depth is carried, so a far-apart stand-in
 * depth never takes over mid-forecast). Both start from the same analysis: never counted together. Both
 * keep their own names, so a depth or reason says which model gave it. History keeps the raw series.
 */
export function withStandIns(series: SpotSeries, s: ScoringSettings): SpotSeries {
  const values = { ...series.values };
  for (const [standIn, main] of Object.entries(s.standIns) as [Model, Model][]) {
    const sub = values[standIn];
    if (!sub) continue;
    const own = values[main] ?? {};
    const kept = Object.fromEntries(
      (Object.entries(sub) as [Variable, Values][]).map(([variable, v]) => {
        const mine = own[variable];
        const has = mine?.some((x) => typeof x === 'number');
        if (variable === 'snow_depth') return [variable, has ? v.map(() => null) : v];
        return [variable, v.map((x, i) => (typeof mine?.[i] === 'number' ? null : x))];
      }),
    );
    values[standIn] = kept;
  }
  return { ...series, values };
}

/** How much a model counts for a variable in the blend (#39); 1 where the settings don't say. */
export const modelWeight = (model: Model, variable: Variable, s: ScoringSettings): number => s.modelWeights[variable]?.[model] ?? 1;

/**
 * Per hour: the weighted mean of the models that have a value; null where none do. A model without a
 * value that hour drops out of both sums, so the others' weights rescale (ICON-D2 outside its area or
 * past its horizon leaves the plain mean of the global models).
 */
export function blend(series: SpotSeries, variable: Variable, s: ScoringSettings): Values {
  const all = (Object.keys(series.values) as Model[]).flatMap((m) => {
    const v = series.values[m]?.[variable];
    return v ? [{ v, w: modelWeight(m, variable, s) }] : [];
  });
  return series.times.map((_, i) => {
    let sum = 0;
    let weights = 0;
    for (const { v, w } of all) {
      const x = v[i];
      if (typeof x === 'number') {
        sum += w * x;
        weights += w;
      }
    }
    return weights > 0 ? sum / weights : null;
  });
}

/** Indices of the hours in the daytime window of `date`. */
export function daytimeHours(local: LocalHour[], date: string, s: ScoringSettings): number[] {
  const idx: number[] = [];
  local.forEach((h, i) => {
    if (h.date === date && h.hour >= s.daytime.fromHour && h.hour < s.daytime.toHour) idx.push(i);
  });
  return idx;
}

const pick = (v: Values, idx: number[]) => idx.map((i) => v[i]).filter((x): x is number => typeof x === 'number');
const max = (xs: number[]) => (xs.length ? Math.max(...xs) : null);
const min = (xs: number[]) => (xs.length ? Math.min(...xs) : null);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Daytime weather for one local day, models blended. */
export function daytimeWeather(series: SpotSeries, local: LocalHour[], date: string, s: ScoringSettings): DaytimeWeather {
  const idx = daytimeHours(local, date, s);
  return {
    windMaxKmh: max(pick(blend(series, 'wind_speed_10m', s), idx)),
    gustMaxKmh: max(pick(blend(series, 'wind_gusts_10m', s), idx)),
    cloudMeanPct: mean(pick(blend(series, 'cloud_cover', s), idx)),
    tempMinC: min(pick(blend(series, 'temperature_2m', s), idx)),
    tempMaxC: max(pick(blend(series, 'temperature_2m', s), idx)),
  };
}

/**
 * What falls in the daytime window (#176), models blended: snow in cm as it falls (our density at each
 * hour's temperature, as the snowpack counts it) and rain in mm, after our split (`withOurSplit`). For the
 * phone page's "snowing" and "rain" icons. null where no hour has a value.
 */
export function daytimePrecip(series: SpotSeries, local: LocalHour[], date: string, s: ScoringSettings): { snowCm: number | null; rainMm: number | null } {
  const idx = daytimeHours(local, date, s);
  const [water, rain, temp] = (['snowfall_water_equivalent', 'rain', 'temperature_2m'] as const).map((v) => blend(series, v, s));
  const snow = idx.flatMap((i) => (typeof water![i] === 'number' && typeof temp![i] === 'number' ? [(water![i]! * 100) / freshDensity(temp![i]!)] : []));
  const sum = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) * 10) / 10 : null);
  return { snowCm: sum(snow), rainMm: sum(pick(rain!, idx)) };
}

/**
 * The sunniest `hours` in a row inside the daytime window (#42), with their wind, gusts and lowest and
 * highest temperature, so a clear morning isn't averaged away by a cloudy afternoon. Ties go to the earlier
 * window; a day shorter than `hours` is one window. null when no hour has cloud data.
 */
export function bestWindow(series: SpotSeries, local: LocalHour[], date: string, hours: number, s: ScoringSettings): DogWindow | null {
  const idx = daytimeHours(local, date, s);
  if (idx.length === 0) return null;
  const [wind, gust, cloud, temp] = (['wind_speed_10m', 'wind_gusts_10m', 'cloud_cover', 'temperature_2m'] as const).map((v) => blend(series, v, s));
  const n = Math.min(hours, idx.length);
  let best: { at: number; cloud: number } | null = null;
  for (let k = 0; k + n <= idx.length; k++) {
    const c = mean(pick(cloud!, idx.slice(k, k + n)));
    if (c !== null && (best === null || c < best.cloud)) best = { at: k, cloud: c };
  }
  if (best === null) return null;
  const w = idx.slice(best.at, best.at + n);
  const fromHour = local[w[0]!]!.hour;
  // Each model's own cloud there, for Piste's confidence (#140); only models with every hour count, as for the snow spread.
  const modelCloudPct = modelSeries(series, 'cloud_cover')
    .map((v) => w.map((i) => v[i]))
    .filter((xs): xs is number[] => xs.every((x) => typeof x === 'number'))
    .map((xs) => mean(xs)!);
  return {
    fromHour,
    toHour: fromHour + n,
    cloudMeanPct: best.cloud,
    modelCloudPct,
    windMaxKmh: max(pick(wind!, w)),
    gustMaxKmh: max(pick(gust!, w)),
    tempMinC: min(pick(temp!, w)),
    tempMaxC: max(pick(temp!, w)),
  };
}

/** Hours of new snow the confidence looks at: the same 72 h the snowpack counts as fresh. */
export const SPREAD_WINDOW_HOURS = 72;

/**
 * How far apart the models are on the snow the score counts: each model's snow water over the 72 h up
 * to the start of the daytime window (08:00), max − min, mm. Water, not cm, because the depth shown
 * depends on our density, not the models' (#46); pass a series with `snowfall_water_equivalent` filled
 * in (`withSnowWater`). Only models with a value for every hour of that window count, so a model whose
 * horizon ends early can't inflate the spread; null with fewer than two, and null when the series
 * doesn't reach 72 h before 08:00.
 */
export function snowSpreadMm(series: SpotSeries, local: LocalHour[], date: string, s: ScoringSettings): number | null {
  const morning = local.findIndex((h) => h.date === date && h.hour === s.daytime.fromHour);
  // A series that doesn't reach 72 h back can't measure the spread: unknown, so low confidence.
  if (morning < SPREAD_WINDOW_HOURS) return null;
  const from = morning - SPREAD_WINDOW_HOURS;
  const totals = modelSeries(series, 'snowfall_water_equivalent')
    .map((v) => v.slice(from, morning))
    .filter((w) => w.length > 0 && w.every((x) => typeof x === 'number'))
    .map((w) => (w as number[]).reduce((a, b) => a + b, 0));
  if (totals.length < 2) return null;
  return Math.round((Math.max(...totals) - Math.min(...totals)) * 10) / 10;
}
