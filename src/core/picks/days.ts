// From real data to what scoring reads: one SpotDay per spot and date (#36).
// Plain TypeScript: no fetch, no clock (the caller passes `now`), no Cloudflare (ADR 0010, 0011).

import type { ForecastQuery, Model, SpotSeries, Variable } from '../open-meteo.ts';
import {
  type AvalancheLevel,
  DEFAULT_SCORING,
  type LocalHour,
  type ScoringSettings,
  type SpotDay,
  bestWindow,
  blend,
  daytimeWeather,
  localise,
  localTime,
  snowSpreadMm,
} from '../scoring/index.ts';
import { buildSnowpack, type Snowpack, type WeatherHour } from '../snowpack/index.ts';
import { type HomeBase, driveHours } from '../drive.ts';
import type { Spot } from '../spots.ts';
import { OPEN_METEO_SNOW_CM_PER_MM, metresToCm, snowfallCmToWaterMm } from '../units.ts';

export const PICKS_VARIABLES: Variable[] = [
  'snowfall',
  'snowfall_water_equivalent',
  'rain',
  'temperature_2m',
  'wind_speed_10m',
  'wind_gusts_10m',
  'cloud_cover',
  'snow_depth',
];
export const PICKS_MODELS: Model[] = ['ecmwf_ifs025', 'gfs_seamless', 'icon_d2'];
/**
 * Past days of weather in the request. Confidence needs at least 3 (the 72 h before 08:00 of day 1,
 * #37 review); the snowpack needs as many as there are for a real base. Open-Meteo's forecast API
 * keeps about two months of past model runs, so asking for more only returns empty hours (seen on
 * 2026-11-28: data from 26–30 September onwards).
 */
export const PICKS_PAST_DAYS = 60;
/** An hour with at least this much snow water counts as snowing, for "hours since the snowfall", mm (about 0.2 cm in Open-Meteo's terms). */
export const SNOWING_MM_PER_HOUR = 0.3;

/** One request for every spot, at its summit, with the past days the snowpack and confidence need. */
export function picksQuery(spots: Spot[], forecastDays = 3): ForecastQuery {
  return {
    locations: spots.map((s) => ({ id: s.id, lat: s.lat, lon: s.lon, elevationM: s.topElevationM })),
    variables: PICKS_VARIABLES,
    models: PICKS_MODELS,
    forecastDays,
    pastDays: PICKS_PAST_DAYS,
  };
}

/** Until avalanche bulletins are read (step 2): no bulletin stays null, an existing one is 'unknown'. */
export const avalancheFor = (spot: Spot): AvalancheLevel => (spot.avalanche === null ? null : 'unknown');

/**
 * Each model's snow water, mm: `snowfall_water_equivalent` where it has a value, otherwise its
 * snowfall cm turned back into water (#46). `snowWaterFallbacks` says where that happened.
 */
export function withSnowWater(series: SpotSeries): SpotSeries {
  const values = Object.fromEntries(
    Object.entries(series.values).map(([model, v]) => {
      const water = series.times.map((_, i) => {
        const swe = v?.snowfall_water_equivalent?.[i];
        if (typeof swe === 'number') return swe;
        const cm = v?.snowfall?.[i];
        return typeof cm === 'number' ? snowfallCmToWaterMm(cm) : null;
      });
      return [model, { ...v, snowfall_water_equivalent: water }];
    }),
  );
  return { ...series, values };
}

/**
 * One data-problem line per model whose snow water was worked out from snowfall cm because the
 * water itself never came, so the report says the value was derived, not lost (#48 review).
 */
export function snowWaterFallbacks(series: SpotSeries): string[] {
  const has = (v: (number | null)[] | undefined) => !!v?.some((x) => typeof x === 'number');
  return (Object.keys(series.values) as Model[])
    .filter((m) => !has(series.values[m]?.snowfall_water_equivalent) && has(series.values[m]?.snowfall))
    .map((m) => `${series.id}: snow water from ${m} worked out from snowfall / ${OPEN_METEO_SNOW_CM_PER_MM}`);
}

/** The models blended (weighted, #39) into the hourly input the snowpack takes. */
export function weatherHours(series: SpotSeries, s: ScoringSettings = DEFAULT_SCORING): WeatherHour[] {
  const vars = ['temperature_2m', 'snowfall_water_equivalent', 'rain', 'wind_speed_10m'] as const;
  const withWater = withSnowWater(series);
  const [temp, snow, rain, wind] = vars.map((v) => blend(withWater, v, s));
  return series.times.map((time, i) => ({
    time,
    temperatureC: temp![i] ?? null,
    snowWaterMm: snow![i] ?? null,
    rainMm: rain![i] ?? null,
    windKmh: wind![i] ?? null,
  }));
}

/** Each model's own snow on the ground at hour `i`, cm (#40); a model without a value is left out, a 0 counts. */
export function modelDepthsCm(series: SpotSeries, i: number): number[] {
  return (Object.keys(series.values) as Model[]).flatMap((m) => {
    const metres = series.values[m]?.snow_depth?.[i];
    return typeof metres === 'number' ? [metresToCm(metres)] : [];
  });
}

/**
 * The depth scoring uses at hour `morning` (#55): ours, or the deeper depth of a model in
 * `s.depth.liftFrom`. Past a model's horizon its last value is carried forward with our snowpack's
 * change since that hour, so day 3 doesn't fall back to our number. `oursAt(i)` is our depth at hour i.
 */
export function liftedDepth(
  series: SpotSeries,
  morning: number,
  oursAt: (i: number) => number,
  s: ScoringSettings = DEFAULT_SCORING,
): SpotDay['depth'] {
  const ours = oursAt(morning);
  let best: SpotDay['depth'] = { cm: ours, source: null };
  for (const m of (Object.keys(s.depth.liftFrom) as Model[]).filter((k) => s.depth.liftFrom[k])) {
    const v = series.values[m]?.snow_depth;
    let j = Math.min(morning, (v?.length ?? 0) - 1);
    while (j >= 0 && typeof v?.[j] !== 'number') j--;
    if (j < 0) continue;
    const carried = metresToCm(v![j] as number) + (j < morning ? ours - oursAt(j) : 0);
    const cm = Math.max(0, Math.round(carried * 10) / 10);
    if (cm > best.cm) best = { cm, source: m };
  }
  return best;
}

/** Hours from the last snowing hour before `morning` to `morning`; null if it didn't snow in the series. */
export function hoursSinceSnowfall(snowWaterMm: (number | null)[], morning: number): number | null {
  for (let i = morning - 1; i >= 0; i--) if ((snowWaterMm[i] ?? 0) >= SNOWING_MM_PER_HOUR) return morning - i;
  return null;
}

/** The local dates to score: today and the next days, as far as the series reaches 08:00. */
export function forecastDates(local: LocalHour[], nowIso: string, count: number, s: ScoringSettings = DEFAULT_SCORING): string[] {
  const today = localTime(nowIso, s.daytime.timeZone).date;
  const dates = [...new Set(local.filter((h) => h.hour === s.daytime.fromHour).map((h) => h.date))];
  return dates.filter((d) => d >= today).slice(0, count);
}

/**
 * One SpotDay per date: snowpack and snowfall up to 08:00, daytime weather, the models' spread, and the
 * drive from `home` when one is given (#43).
 */
export function spotDays(spot: Spot, series: SpotSeries, dates: string[], s: ScoringSettings = DEFAULT_SCORING, home: HomeBase | null = null): SpotDay[] {
  const local = localise(series.times, s);
  const drive = home ? driveHours(home, spot, s) : null;
  const water = withSnowWater(series);
  const hours = weatherHours(water, s);
  const snow = hours.map((h) => h.snowWaterMm);
  const snowpackAt = new Map<number, Snowpack>();
  const packAt = (i: number) => {
    if (!snowpackAt.has(i)) snowpackAt.set(i, buildSnowpack(hours.slice(0, i)));
    return snowpackAt.get(i)!;
  };
  return dates.flatMap((date) => {
    const morning = local.findIndex((h) => h.date === date && h.hour === s.daytime.fromHour);
    if (morning < 0) return [];
    return [{
      spot: { id: spot.id, name: spot.name, lifts: spot.lifts, dogs: spot.dogs, ground: spot.ground },
      date,
      weekday: local[morning]!.weekday,
      snowpack: packAt(morning),
      depth: liftedDepth(series, morning, (i) => packAt(i).depthCm, s),
      hoursSinceSnowfall: hoursSinceSnowfall(snow, morning),
      daytime: daytimeWeather(series, local, date, s),
      dogWindow: bestWindow(series, local, date, s.dog.windowHours, s),
      driveHours: drive,
      snowSpreadMm: snowSpreadMm(water, local, date, s),
      modelDepthsCm: modelDepthsCm(series, morning),
      avalancheLevel: avalancheFor(spot),
    }];
  });
}
