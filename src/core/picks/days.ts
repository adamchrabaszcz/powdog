// From real data to what scoring reads: one SpotDay per spot and date (#36).
// Plain TypeScript: no fetch, no clock (the caller passes `now`), no Cloudflare (ADR 0010, 0011).

import { dayAfter } from '../labels.ts';
import { type LiftStatus, statusOn } from '../lift-status.ts';
import type { ForecastQuery, Model, SpotSeries, Variable } from '../open-meteo.ts';
import {
  type AvalancheLevel,
  DEFAULT_SCORING,
  type LocalHour,
  type ScoringSettings,
  type SpotDay,
  bestWindow,
  blend,
  daytimePrecip,
  daytimeWeather,
  localise,
  localTime,
  SPREAD_WINDOW_HOURS,
  snowSpreadMm,
  withStandIns,
} from '../scoring/index.ts';
import { type Run, runsAgreement } from '../short-range.ts';
import { blendedSnowCm } from '../snow-cm.ts';
import { type Anchor, buildSnowpack, type Snowpack, type WeatherHour } from '../snowpack/index.ts';
import { sideNote } from '../scoring/side.ts';
import type { Exposure, Ground, Spot } from '../spots.ts';
import type { ByHeight, StationNote, StationPick } from '../stations.ts';
import type { SplitLoop } from '../tours-builds.ts';
import { OPEN_METEO_SNOW_CM_PER_MM, metresToCm, snowfallCmToWaterMm } from '../units.ts';
import { baseSeries, median, snowFromM } from './base.ts';

export const PICKS_VARIABLES: Variable[] = [
  'snowfall',
  'snowfall_water_equivalent',
  'rain',
  'precipitation',
  'freezing_level_height',
  'temperature_2m',
  'wind_speed_10m',
  'wind_gusts_10m',
  'cloud_cover',
  'snow_depth',
  // The sun at the top (#264): total cloud counts valley fog and thin high cloud, so scoring reads the sun's own
  // minutes, and the low cloud says when the top is above a sea of cloud.
  'sunshine_duration',
  'cloud_cover_low',
];
/**
 * Two global models and two high-resolution ones (#104): ECMWF at 9 km and GFS everywhere; ICON-D2 (~2 km)
 * where it reaches, and DMI's HARMONIE-AROME (~2 km) at every spot, the only high-resolution model in
 * the Beskids and Tatras. ICON-EU (~7 km) stands in for ICON-D2 where and when it has no value (#114,
 * `standIns`). Their known gaps are in config/models.json.
 */
export const PICKS_MODELS: Model[] = ['ecmwf_ifs', 'gfs_seamless', 'icon_d2', 'icon_eu', 'dmi_harmonie_arome_europe'];
/**
 * Past days of weather in the request. Confidence needs at least 3 (the 72 h before 08:00 of day 1,
 * #37 review); the snowpack needs as many as there are for a real base. Open-Meteo's forecast API
 * keeps about two months of past model runs, so asking for more only returns empty hours (seen on
 * 2026-11-28: data from 26–30 September onwards).
 */
export const PICKS_PAST_DAYS = 60;
/** An hour with at least this much snow water counts as snowing, for "hours since the snowfall", mm (about 0.2 cm in Open-Meteo's terms). */
export const SNOWING_MM_PER_HOUR = 0.3;

/**
 * Models asked for snow depth only, in their own request (#119): KNMI's HARMONIE-AROME (~5.5 km), an
 * independent high-resolution depth for the depth check. Its other variables aren't needed.
 */
export const PICKS_DEPTH_MODELS: Model[] = ['knmi_harmonie_arome_europe'];

/** The snow-depth request: the same spots, heights and hours as `picksQuery`, so the two merge per spot. */
export function picksDepthQuery(spots: Spot[], forecastDays = 3): ForecastQuery {
  return { ...picksQuery(spots, forecastDays), variables: ['snow_depth'], models: PICKS_DEPTH_MODELS };
}

/**
 * The bottom's temperature (#236): the spots with a `basePoint`, asked there at their `baseElevationM`, the
 * same models, hours and days as `picksQuery`, temperature only, so it lines up hour for hour
 * (`withBaseTemperatures`). Empty when no spot has a base point: no request then.
 */
export function basePointQuery(spots: Spot[], forecastDays = 3): ForecastQuery {
  return {
    ...picksQuery(spots, forecastDays),
    locations: spots.flatMap((s) => (s.basePoint ? [{ id: s.id, lat: s.basePoint.lat, lon: s.basePoint.lon, elevationM: s.baseElevationM }] : [])),
    variables: ['temperature_2m'],
  };
}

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

/**
 * A spot's level on a date: no bulletin region stays null; with one, the bulletin's level (#185, `levels`
 * from `avalancheTable`), or 'unknown' where none was read for that date. Never a guess.
 */
export const avalancheFor = (spot: Spot, date?: string, levels?: Record<string, AvalancheLevel>): AvalancheLevel =>
  spot.avalanche === null ? null : ((date !== undefined ? levels?.[date] : undefined) ?? 'unknown');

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
 * Each model's rain and snow water split by us at the spot's height (#122, `s.split`), after
 * `withSnowWater`. Per hour the total is the model's `precipitation` (or its rain + snow water where that's
 * missing): all snow water when the freezing level is at or below the summit (plus `freezingLevelMarginM`)
 * and the summit is below `snowBelowC`, all rain otherwise. The split replaces the model's two parts and never adds to them, so
 * snow water + rain stay the total. A model without a freezing level takes the other models' median for
 * that hour; an hour without a total, a temperature or any freezing level keeps the model's own split, as
 * does a series without its height. Models in `dropColdRain` keep their own snow; only their cold rain goes.
 * `dropColdRain: false` splits every model's total, theirs too: at the base (#231, ADR 0016) a model's snow
 * water is still the top cell's.
 */
export function withOurSplit(series: SpotSeries, s: ScoringSettings = DEFAULT_SCORING, opts: { dropColdRain?: boolean } = {}): SpotSeries {
  const top = series.elevationM;
  if (top === undefined) return series;
  const models = Object.keys(series.values) as Model[];
  const levels = series.times.map((_, i) =>
    models.flatMap((m) => {
      const fl = series.values[m]?.freezing_level_height?.[i];
      return typeof fl === 'number' ? [fl] : [];
    }),
  );
  const values = Object.fromEntries(
    models.map((m) => {
      const v = series.values[m];
      if (!v?.rain && !v?.precipitation) return [m, v];
      const dropOnly = (opts.dropColdRain ?? true) && s.split.dropColdRain.includes(m);
      const rain: (number | null)[] = [];
      const snow: (number | null)[] = [];
      series.times.forEach((_, i) => {
        const r = v.rain?.[i] ?? null;
        const sw = v.snowfall_water_equivalent?.[i] ?? null;
        const p = v.precipitation?.[i];
        const t = v.temperature_2m?.[i];
        const own = v.freezing_level_height?.[i];
        const fl = typeof own === 'number' ? own : levels[i]!.length ? median(levels[i]!) : null;
        const total = typeof p === 'number' ? p : r !== null && sw !== null ? r + sw : null;
        if (total === null || typeof t !== 'number' || fl === null) {
          rain.push(r);
          snow.push(sw);
          return;
        }
        const cold = fl <= top + s.split.freezingLevelMarginM && t < s.split.snowBelowC;
        if (dropOnly) {
          rain.push(cold ? 0 : r);
          snow.push(sw);
        } else {
          rain.push(cold ? 0 : total);
          snow.push(cold ? total : 0);
        }
      });
      return [m, { ...v, rain, snowfall_water_equivalent: snow }];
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
  const vars = ['temperature_2m', 'snowfall_water_equivalent', 'rain', 'wind_speed_10m', 'cloud_cover'] as const;
  const withWater = withSnowWater(series);
  const [temp, snow, rain, wind, cloud] = vars.map((v) => blend(withWater, v, s));
  // The snow's depth through the one conversion (#193): each model's cm at its own temperature, blended.
  const cm = blendedSnowCm(withWater, s);
  return series.times.map((time, i) => ({
    time,
    temperatureC: temp![i] ?? null,
    snowWaterMm: snow![i] ?? null,
    snowCm: cm[i] ?? null,
    rainMm: rain![i] ?? null,
    windKmh: wind![i] ?? null,
    cloudPct: cloud![i] ?? null,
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
  let best: SpotDay['depth'] = { cm: oursAt(morning), source: null };
  for (const m of (Object.keys(s.depth.liftFrom) as Model[]).filter((k) => s.depth.liftFrom[k])) {
    const cm = carriedModelDepth(series, m, morning, oursAt);
    if (cm !== null && cm > best.cm) best = { cm, source: m };
  }
  return best;
}

/**
 * One model's snow on the ground at hour `morning`, cm: its own value, or past its horizon its last
 * value carried forward with our snowpack's change since that hour. null when it never had one.
 */
export function carriedModelDepth(series: SpotSeries, model: Model, morning: number, oursAt: (i: number) => number): number | null {
  const v = series.values[model]?.snow_depth;
  let j = Math.min(morning, (v?.length ?? 0) - 1);
  while (j >= 0 && typeof v?.[j] !== 'number') j--;
  if (j < 0) return null;
  const carried = metresToCm(v![j] as number) + (j < morning ? oursAt(morning) - oursAt(j) : 0);
  return Math.max(0, Math.round(carried * 10) / 10);
}

/**
 * Each trusted model's snow on the ground (#99, `confidence.depthTrusted`) at hour `morning`, cm, carried
 * past its horizon like the depth itself: ICON-D2 or ICON-EU outside its area (#114, never both after
 * `withStandIns`), and KNMI (#119). A model without a depth is left out.
 */
export function trustedDepthsCm(series: SpotSeries, morning: number, oursAt: (i: number) => number, s: ScoringSettings = DEFAULT_SCORING): number[] {
  return s.confidence.depthTrusted.map((m) => carriedModelDepth(series, m, morning, oursAt)).filter((x): x is number => x !== null);
}

/** The trusted depths' mean, cm; null where none has one, so the depth check falls back to counting every model equally. */
export function trustedDepthCm(series: SpotSeries, morning: number, oursAt: (i: number) => number, s: ScoringSettings = DEFAULT_SCORING): number | null {
  const depths = trustedDepthsCm(series, morning, oursAt, s);
  return depths.length ? Math.round((depths.reduce((a, b) => a + b, 0) / depths.length) * 10) / 10 : null;
}

/** Hours from the last snowing hour before `morning` to `morning`; null if it didn't snow in the series. */
export function hoursSinceSnowfall(snowWaterMm: (number | null)[], morning: number): number | null {
  for (let i = morning - 1; i >= 0; i--) if ((snowWaterMm[i] ?? 0) >= SNOWING_MM_PER_HOUR) return morning - i;
  return null;
}

/**
 * The local dates to score: `from` (a local date, YYYY-MM-DD; absent: today) and the next days, as far as
 * the series reaches 08:00.
 */
export function forecastDates(local: LocalHour[], nowIso: string, count: number, s: ScoringSettings = DEFAULT_SCORING, from?: string): string[] {
  const first = from ?? localTime(nowIso, s.daytime.timeZone).date;
  const dates = [...new Set(local.filter((h) => h.hour === s.daytime.fromHour).map((h) => h.date))];
  return dates.filter((d) => d >= first).slice(0, count);
}

/**
 * The first local date a run made at `nowIso` scores: today until the daytime window ends, then tomorrow.
 * After `s.daytime.toHour` today can't be ridden, so the run scores from tomorrow (#198).
 */
export function firstScoredDate(nowIso: string, s: ScoringSettings = DEFAULT_SCORING): string {
  const { date, hour } = localTime(nowIso, s.daytime.timeZone);
  return hour < s.daytime.toHour ? date : dayAfter(date);
}

/**
 * The series without the snow depths `s.depth.ignoreOn` names for this ground (#119): KNMI's glacier
 * cells keep ~50 cm through the summer, so on a glacier its depth says little about this season's snow.
 * Scoring only; history keeps them.
 */
export function withoutIgnoredDepths(series: SpotSeries, ground: Ground, s: ScoringSettings = DEFAULT_SCORING): SpotSeries {
  const ignored = (Object.keys(s.depth.ignoreOn) as Model[]).filter((m) => s.depth.ignoreOn[m]?.includes(ground) && series.values[m]);
  if (ignored.length === 0) return series;
  const values = { ...series.values };
  for (const m of ignored) values[m] = { ...values[m], snow_depth: series.times.map(() => null) };
  return { ...series, values };
}

/**
 * One SpotDay per date and side the spot is ridden on (#68): snowpack (with the sun on that side) and
 * snowfall up to 08:00, daytime weather, the models' spread. Ranking keeps each spot's best side.
 * Shared for everyone: nothing personal goes in (personal.ts, #61). Stand-ins (ICON-EU for ICON-D2,
 * #114) are applied first, so every part below counts one of the two per hour, and depths a model
 * can't be read for on this ground are left out (#119).
 */
/**
 * The models' new snow from `from` to `to` (ms), cm: each hour's `snowCm`, the one conversion's blend of the
 * models' own (#193), as the ensemble runs are counted with it too (#102), so the two compare like for like.
 */
function modelsCm(hours: WeatherHour[], from: number, to: number): number {
  return hours.reduce((cm, h) => {
    const t = Date.parse(h.time);
    return t < from || t >= to || typeof h.snowCm !== 'number' ? cm : cm + h.snowCm;
  }, 0);
}

/**
 * How many runs agree on the snow still to fall in the score's window (`SPREAD_WINDOW_HOURS` up to the
 * morning): only the part from now on, as what has fallen is the same in every run (#102).
 */
function runsAgreeAt(ensemble: { runs: Run[]; now: number }, hours: WeatherHour[], morning: number, s: ScoringSettings) {
  const from = Math.max(morning - SPREAD_WINDOW_HOURS * 3_600_000, Math.floor(ensemble.now / 3_600_000) * 3_600_000);
  return runsAgreement(ensemble.runs, from, morning, modelsCm(hours, from, morning), s);
}

/** The index of the series hour holding the instant `at` (hours are UTC, each from its start), or -1. */
export function hourOf(times: string[], at: string): number {
  const t = Date.parse(at);
  return times.findIndex((h) => {
    const from = Date.parse(h);
    return t >= from && t < from + 3_600_000;
  });
}

/**
 * A height's reading as an anchor (#234, ADR 0017), with how it's shown. A check never anchors. An anchor whose
 * reading is more than `stations.maxAnchorGapCm` from our own unanchored depth on the flat side at its hour
 * (`flatAt`: a drift, a sensor reading wrong) doesn't either: it's shown, marked `far`. Otherwise our snowpack
 * starts from it at that hour; one outside the series is shown only.
 */
export function stationAnchor(
  pick: StationPick | undefined,
  times: string[],
  flatAt: (i: number) => number,
  s: ScoringSettings = DEFAULT_SCORING,
): { anchor?: Anchor; note?: StationNote } {
  if (!pick) return {};
  const hour = hourOf(times, pick.at);
  if (pick.role !== 'anchor' || hour < 0) return { note: { ...pick, anchored: false } };
  if (Math.abs(pick.depthCm - flatAt(hour)) > s.stations.maxAnchorGapCm) return { note: { ...pick, anchored: false, far: true } };
  return { anchor: { hour, depthCm: pick.depthCm }, note: { ...pick, anchored: true } };
}

/**
 * A side's anchored depth (#234): the reading (taken on the flat) plus how far that side's own depth was from the
 * flat side's at the reading's hour, cm, never below 0. The sun and wind still make the sides differ.
 */
export const sideAnchorCm = (readingCm: number, sideCm: number, flatCm: number) => Math.max(0, readingCm + sideCm - flatCm);

/** The station a depth started from, as `SpotDay.depth` names it (#234). */
const depthStation = (n: StationNote) => ({ kind: 'station' as const, name: n.name, elevM: n.elevM, at: n.at, source: n.source, depthCm: n.depthCm });

/**
 * The snow at the spot's base per date (#231, ADR 0016), or null for a spot without a base below its top. The
 * top's weather moved down (`baseSeries`), our split there for every model, DMI's own snow too (`dropColdRain`
 * is the top's only), the stand-ins, then our snowpack on the flat side at `morning`, as the top's; and how far
 * down the top's new snow falls that day (`snowFromM`, from the top's `snow`, freezing levels and temperature, #243). Scores don't read it.
 * A base station's reading (`pick`, #234) anchors that snowpack as the top's is (`stationAnchor`); `note` says how it's shown.
 */
function baseOf(
  spot: Spot,
  raw: SpotSeries,
  top: { local: LocalHour[]; snow: (number | null)[] },
  s: ScoringSettings,
  pick?: StationPick,
): { at: (date: string, morning: number) => NonNullable<SpotDay['base']>; note?: StationNote } | null {
  const { baseElevationM: baseM, topElevationM: topM } = spot;
  if (typeof baseM !== 'number' || baseM >= topM) return null;
  const hours = weatherHours(withStandIns(withOurSplit(withSnowWater(baseSeries(raw, topM, baseM, s)), s, { dropColdRain: false }), s), s);
  const slope = { lat: spot.lat, lon: spot.lon, exposure: 'flat' as const };
  const { anchor, note } = stationAnchor(pick, raw.times, (i) => buildSnowpack(hours.slice(0, i), {}, slope).depthCm, s);
  return {
    at: (date, morning) => {
      const depthCm = Math.round(buildSnowpack(hours.slice(0, morning), {}, slope, anchor).depthCm);
      const from = snowFromM(raw, top.snow, top.local, date, { baseM, topM }, SNOWING_MM_PER_HOUR, s);
      return { heightM: baseM, depthCm, ...(from !== undefined && { snowFromM: from }) };
    },
    ...(note && { note }),
  };
}

export function spotDays(
  spot: Spot,
  raw: SpotSeries,
  dates: string[],
  s: ScoringSettings = DEFAULT_SCORING,
  levels?: Record<string, AvalancheLevel>,
  /** The short-range ensembles' runs at this spot and the run's time (#102); absent: none read. */
  ensemble?: { runs: Run[]; now: number },
  /** The dates whose bulletin isn't out yet (#206, `bulletinNotOutYet`); absent: none. */
  notOutYet: string[] = [],
  /** The dates whose bulletin is out but gives no level (#222); absent: none. */
  noLevel: string[] = [],
  /** The stations' readings for this spot, per height (#234, `pickReadings`); absent: none, model-only. */
  stations: ByHeight<StationPick> = {},
  /** Its resort's current open status (#252, `currentStatuses`); absent: none, as before. */
  liftStatus?: LiftStatus,
  /** Its modelled split loops from its live tours build (#340, `splitTours`); absent: none, as before. */
  tours?: SplitLoop[],
): SpotDay[] {
  // Snow water first (#46) and our rain/snow split (#122), so the stand-in decides per hour on the water
  // each model really has.
  const series = withoutIgnoredDepths(withStandIns(withOurSplit(withSnowWater(raw), s), s), spot.ground, s);
  const local = localise(series.times, s);
  const hours = weatherHours(series, s);
  const snow = hours.map((h) => h.snowWaterMm);
  // Anchored or not is part of the key (#234): before the anchor's hour the two are the same, from it they differ.
  const cache = new Map<string, Snowpack>();
  const packAt = (exposure: Exposure, i: number, anchor?: Anchor) => {
    const key = `${exposure}:${i}:${anchor ? 'anchored' : 'ours'}`;
    if (!cache.has(key)) cache.set(key, buildSnowpack(hours.slice(0, i), {}, { lat: spot.lat, lon: spot.lon, exposure }, anchor));
    return cache.get(key)!;
  };
  // The top's reading (#234): judged against our flat side's own depth at its hour. Each side starts from the
  // reading plus how far that side's own depth was from the flat side's then, never below 0.
  const top = stationAnchor(stations.top, series.times, (i) => packAt('flat', i).depthCm, s);
  const sideAnchor = (exposure: Exposure): Anchor | undefined => {
    const a = top.anchor;
    if (!a || exposure === 'flat') return a;
    return { hour: a.hour, depthCm: sideAnchorCm(a.depthCm, packAt(exposure, a.hour).depthCm, packAt('flat', a.hour).depthCm) };
  };
  const base = baseOf(spot, raw, { local, snow }, s, stations.base);
  const notes: ByHeight<StationNote> = { ...(top.note && { top: top.note }), ...(base?.note && { base: base.note }) };
  return dates.flatMap((date) => {
    const morning = local.findIndex((h) => h.date === date && h.hour === s.daytime.fromHour);
    if (morning < 0) return [];
    // What's open applies on its own date, carried a few days after, never before (#252).
    const open = statusOn(liftStatus, date, s);
    const shared = {
      spot: {
        id: spot.id,
        name: spot.name,
        lifts: spot.lifts,
        dogs: spot.dogs,
        ground: spot.ground,
        ...(spot.pisteKm !== undefined && { pisteKm: spot.pisteKm }),
        ...(spot.liftCount !== undefined && { liftCount: spot.liftCount }),
        sides: spot.exposure.length,
        topM: spot.topElevationM,
      },
      date,
      weekday: local[morning]!.weekday,
      hoursSinceSnowfall: hoursSinceSnowfall(snow, morning),
      daytime: daytimeWeather(series, local, date, s),
      precip: daytimePrecip(series, local, date, s),
      dogWindow: bestWindow(series, local, date, s.dog.windowHours, s),
      snowSpreadMm: snowSpreadMm(series, local, date, s),
      ...(ensemble && { runsAgree: runsAgreeAt(ensemble, hours, Date.parse(series.times[morning]!), s) }),
      modelDepthsCm: modelDepthsCm(series, morning),
      avalancheLevel: avalancheFor(spot, date, levels),
      ...(notOutYet.includes(date) && { avalancheNotOutYet: true }),
      ...(noLevel.includes(date) && { avalancheNoLevel: true }),
      ...(base && { base: base.at(date, morning) }),
      ...(Object.keys(notes).length > 0 && { stations: notes }),
      ...(open && { liftStatus: open }),
      ...(tours && { tours: { split: tours } }),
    };
    // Anchored from the reading's hour on: a morning before it is ours alone, as today (#234).
    const anchored = top.anchor !== undefined && top.anchor.hour < morning;
    return spot.exposure.map((side) => {
      const snowpack = packAt(side, morning, anchored ? sideAnchor(side) : undefined);
      const flat = side === 'flat' ? snowpack : packAt('flat', morning, anchored ? sideAnchor('flat') : undefined);
      // The models are carried past their horizon with our unanchored change: the weather's, not the reset (#234).
      const oursAt = (i: number) => packAt(side, i).depthCm;
      const trusted = trustedDepthsCm(series, morning, oursAt, s);
      return {
        ...shared,
        snowpack,
        // Anchored, the depth is ours from the reading and names the station; no model lifts it (#234).
        depth: anchored && top.note ? { cm: snowpack.depthCm, source: depthStation(top.note) } : liftedDepth(series, morning, oursAt, s),
        trustedDepthCm: trustedDepthCm(series, morning, oursAt, s),
        trustedSpreadCm: trusted.length ? Math.round((Math.max(...trusted) - Math.min(...trusted)) * 10) / 10 : null,
        side: sideNote(side, snowpack, flat, spot.exposure.length),
      };
    });
  });
}
