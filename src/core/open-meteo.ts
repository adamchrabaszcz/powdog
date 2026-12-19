// Open-Meteo client: builds batched requests and turns responses into per-spot series (ADR 0003).
// Plain TypeScript with no fetch and no Cloudflare APIs (ADR 0010): the caller does the HTTP.
//
// Gaps are reported, never filled: a missing or empty variable stays null and is listed in
// `problems`, so scoring can say "no data" instead of reading it as zero. A model's known gaps
// (outside its area, before and after its range) are listed once in `coverage` instead (#98).

import { type Coverage, type ExpectedGaps, modelGaps } from './coverage.ts';

export const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
export const ENSEMBLE_URL = 'https://ensemble-api.open-meteo.com/v1/ensemble';

/**
 * The models powdog has asked Open-Meteo for. `ecmwf_ifs025` (ECMWF at 0.25°, ~25 km) was replaced by
 * `ecmwf_ifs` (~9 km) in #104; it stays here so history rows and recorded responses from before still
 * read, and is never relabelled as the 9 km run.
 */
export type Model =
  | 'ecmwf_ifs'
  | 'ecmwf_ifs025'
  | 'gfs_seamless'
  | 'icon_d2'
  | 'icon_eu'
  | 'dmi_harmonie_arome_europe'
  | 'knmi_harmonie_arome_europe'
  | 'icon_d2_eps'
  | 'icon_eu_eps';
/** How a model is named in what riders read. */
export const MODEL_LABELS: Record<Model, string> = {
  ecmwf_ifs: 'ECMWF',
  ecmwf_ifs025: 'ECMWF 0.25°',
  gfs_seamless: 'GFS',
  icon_d2: 'ICON-D2',
  icon_eu: 'ICON-EU',
  dmi_harmonie_arome_europe: 'DMI HARMONIE',
  knmi_harmonie_arome_europe: 'KNMI HARMONIE',
  icon_d2_eps: 'ICON-D2-EPS',
  icon_eu_eps: 'ICON-EU-EPS',
};

/** Hourly variables powdog uses, in the units Open-Meteo returns. The parser passes values through unchanged. */
export type Variable =
  | 'snowfall' // cm, converted from water at a fixed 0.7 cm per mm (units.ts)
  | 'snowfall_water_equivalent' // mm; served for every model though the hourly docs don't list it (#46)
  | 'rain' // mm, large-scale only: Open-Meteo's convective `showers` are in neither it nor snow water
  | 'precipitation' // mm, the total: rain, showers and snow water (#122)
  | 'temperature_2m' // °C
  | 'wind_speed_10m' // km/h
  | 'wind_gusts_10m' // km/h
  | 'freezing_level_height' // m above sea level
  | 'cloud_cover' // %, every layer: valley fog under the summit and thin high cloud too
  | 'cloud_cover_low' // %, the low layer only: a sea of cloud under a sunny top (#264)
  | 'snow_depth' // METRES, not cm: convert with metresToCm (units.ts)
  | 'sunshine_duration'; // seconds of sun in the hour: a share with sunSharePct (units.ts, #264)

export interface Location {
  id: string;
  lat: number;
  lon: number;
  /** Forecasts are downscaled to this height (the spot's top), metres above sea level. */
  elevationM: number;
}

export interface ForecastQuery {
  locations: Location[];
  variables: Variable[];
  models: Model[];
  forecastDays: number;
  /** Past days of weather before today, for the snowpack (up to 92). */
  pastDays?: number;
}

export interface EnsembleQuery {
  locations: Location[];
  variables: Variable[];
  model: Model;
  forecastDays: number;
}

type Values = (number | null)[];

export interface SpotSeries {
  id: string;
  /** Hour starts in UTC, ISO 8601 with a trailing Z. */
  times: string[];
  /** values[model][variable][hour]; null where the model has no value. */
  values: Partial<Record<Model, Partial<Record<Variable, Values>>>>;
  /** The height the values are for, m: the summit. Our rain/snow split needs it (#122); without it the models' own split stays. */
  elevationM?: number;
  /**
   * Each model's temperature at the spot's bottom, asked at its `basePoint` (#236), on the same hours; the
   * bottom's pipeline reads it instead of the top's moved down. Absent: no base point, or its request failed.
   */
  baseTemperature?: Partial<Record<Model, Values>>;
}

export interface EnsembleSeries {
  id: string;
  times: string[];
  /** members[variable][member][hour]; member 0 is the control run. */
  members: Partial<Record<Variable, Values[]>>;
}

export interface Parsed<T> {
  series: T[];
  /** Human-readable gaps and mismatches, e.g. "praded: freezing_level_height from ecmwf_ifs025 is empty". */
  problems: string[];
  /** Known gaps, not faults: a model outside its area or past its range (#98). */
  coverage: Coverage[];
}

function locationParams(locations: Location[]): Record<string, string> {
  return {
    latitude: locations.map((l) => l.lat).join(','),
    longitude: locations.map((l) => l.lon).join(','),
    elevation: locations.map((l) => l.elevationM).join(','),
  };
}

function url(base: string, params: Record<string, string>): string {
  // Commas stay readable; Open-Meteo accepts them unencoded.
  return `${base}?${Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v).replaceAll('%2C', ',')}`).join('&')}`;
}

/** One request for all locations; times come back in UTC. */
export function forecastUrl(q: ForecastQuery): string {
  return url(FORECAST_URL, {
    ...locationParams(q.locations),
    hourly: q.variables.join(','),
    models: q.models.join(','),
    forecast_days: String(q.forecastDays),
    ...(q.pastDays ? { past_days: String(q.pastDays) } : {}),
    timezone: 'GMT',
  });
}

export function ensembleUrl(q: EnsembleQuery): string {
  return url(ENSEMBLE_URL, {
    ...locationParams(q.locations),
    hourly: q.variables.join(','),
    models: q.model,
    forecast_days: String(q.forecastDays),
    timezone: 'GMT',
  });
}

interface RawLocation {
  elevation?: number;
  hourly?: Record<string, Values | string[]>;
}

/** Open-Meteo returns an array for several locations and a single object for one; errors come as {error, reason}. */
function rawLocations(json: unknown, expected: number, problems: string[]): RawLocation[] | null {
  if (json && typeof json === 'object' && 'error' in json) {
    problems.push(`Open-Meteo error: ${String((json as { reason?: unknown }).reason ?? 'unknown')}`);
    return null;
  }
  const list: unknown[] = Array.isArray(json) ? json : [json];
  // A failed or empty fetch can hand us null, a string or nulls inside the list: report, don't crash.
  if (!list.every((r) => r !== null && typeof r === 'object' && !Array.isArray(r))) {
    problems.push('Open-Meteo returned no usable data');
    return null;
  }
  if (list.length !== expected) {
    problems.push(`expected ${expected} locations, got ${list.length}`);
    return null;
  }
  return list as RawLocation[];
}

function hoursOf(raw: RawLocation, id: string, problems: string[]): string[] | null {
  const time = raw.hourly?.time;
  if (!Array.isArray(time) || time.length === 0) {
    problems.push(`${id}: no hourly times`);
    return null;
  }
  return (time as string[]).map((t) => (t.endsWith('Z') ? t : `${t}Z`));
}

function checkElevation(raw: RawLocation, loc: Location, problems: string[]): void {
  if (raw.elevation !== undefined && Math.abs(raw.elevation - loc.elevationM) > 1) {
    problems.push(`${loc.id}: forecast is for ${raw.elevation} m, not the requested ${loc.elevationM} m`);
  }
}

interface Column {
  /** Exactly `hours` values: padded with null or trimmed, so indexing by hour is always safe. */
  values: Values;
  /** The key wasn't in the response at all. */
  absent: boolean;
  /** A length that doesn't match the times: always a problem. */
  mismatch: string | null;
  /** The gaps in words (missing, empty, N of M hours missing): a problem unless they're coverage (#98). */
  gaps: string | null;
}

/** Reads one series as exactly `hours` values, and says what's wrong with it, if anything. */
function column(raw: RawLocation, key: string, hours: number, label: string): Column {
  const col = raw.hourly?.[key];
  if (!Array.isArray(col)) return { values: Array<number | null>(hours).fill(null), absent: true, mismatch: null, gaps: `${label} is missing` };
  const mismatch = col.length !== hours ? `${label} has ${col.length} values for ${hours} hours` : null;
  const values = Array.from({ length: hours }, (_, i) => {
    const v: unknown = col[i];
    return typeof v === 'number' ? v : null;
  });
  const missing = values.filter((v) => v === null).length;
  const gaps = missing === values.length ? `${label} is empty` : missing > 0 ? `${label} has ${missing} of ${values.length} hours missing` : null;
  return { values, absent: false, mismatch, gaps };
}

/** Only the last hours of the last day are empty: the model's horizon ends within it, not a gap. */
const endsEarly = (v: Values) => {
  const last = v.findLastIndex((x) => x !== null);
  return last >= 0 && v.length - 1 - last < 24 && v.slice(0, last + 1).every((x) => x !== null);
};

/**
 * Reads a column and reports everything wrong with it: for series without a coverage check (ensembles).
 * An ensemble that ends a few hours before the last day asked for (ECMWF's 15th day ends at 12:00 UTC)
 * isn't a problem (#142); its last hours stay null.
 */
function reportedColumn(raw: RawLocation, key: string, hours: number, label: string, problems: string[]): Values {
  const c = column(raw, key, hours, label);
  for (const p of [c.mismatch, endsEarly(c.values) ? null : c.gaps]) if (p) problems.push(p);
  return c.values;
}

/**
 * Every spot's series per model. A model's gaps at a spot that its known gaps list (config/models.json,
 * `modelCoverage`) explains are recorded in `coverage`, once; any other gap stays a problem, one per
 * variable as before. `now` is the run time, which an early-ending forecast is measured from.
 */
export function parseForecast(json: unknown, q: ForecastQuery, opts: { now?: string; expected?: ExpectedGaps } = {}): Parsed<SpotSeries> {
  const problems: string[] = [];
  const coverage: Coverage[] = [];
  const raws = rawLocations(json, q.locations.length, problems);
  if (!raws) return { series: [], problems, coverage };
  const series: SpotSeries[] = [];
  q.locations.forEach((loc, i) => {
    const raw = raws[i]!;
    const times = hoursOf(raw, loc.id, problems);
    if (!times) return;
    checkElevation(raw, loc, problems);
    const values: SpotSeries['values'] = {};
    for (const model of q.models) {
      const columns = q.variables.map((variable) => {
        // With one model Open-Meteo drops the model suffix from the key.
        const key = q.models.length === 1 ? variable : `${variable}_${model}`;
        return [variable, column(raw, key, times.length, `${loc.id}: ${variable} from ${model}`)] as const;
      });
      // A series of the wrong length is a broken response, never coverage: all its gaps stay problems.
      const broken = columns.some(([, c]) => c.mismatch);
      const byVar = Object.fromEntries(columns.map(([v, c]) => [v, c.absent ? null : c.values]));
      const known = broken ? { coverage: [], explained: [] } : modelGaps(loc.id, model, byVar, times, opts);
      coverage.push(...known.coverage);
      for (const [variable, c] of columns) {
        if (c.mismatch) problems.push(c.mismatch);
        if (c.gaps && !known.explained.includes(variable)) problems.push(c.gaps);
      }
      values[model] = Object.fromEntries(columns.map(([v, c]) => [v, c.values]));
    }
    series.push({ id: loc.id, times, values, elevationM: loc.elevationM });
  });
  return { series, problems, coverage };
}

/**
 * A second forecast request's models added to the first's, spot by spot (#119: KNMI's snow depth comes
 * on its own, since one request asks every model for every variable). Only where both have the same
 * hours; a spot whose hours differ keeps the first's models and says so. Problems and coverage of both.
 */
export function mergeSeries(main: Parsed<SpotSeries>, extra: Parsed<SpotSeries>): Parsed<SpotSeries> {
  const problems = [...main.problems, ...extra.problems];
  const byId = new Map(extra.series.map((s) => [s.id, s]));
  const series = main.series.map((s) => {
    const more = byId.get(s.id);
    if (!more) return s;
    if (more.times.length !== s.times.length || more.times[0] !== s.times[0]) {
      problems.push(`${s.id}: the second request's hours (${more.times[0]}, ${more.times.length}) differ from the first's (${s.times[0]}, ${s.times.length}); its models are left out`);
      return s;
    }
    return { ...s, values: { ...s.values, ...more.values } };
  });
  return { series, problems, coverage: [...main.coverage, ...extra.coverage] };
}

export function parseEnsemble(json: unknown, q: EnsembleQuery): Parsed<EnsembleSeries> {
  const problems: string[] = [];
  const raws = rawLocations(json, q.locations.length, problems);
  if (!raws) return { series: [], problems, coverage: [] };
  const series: EnsembleSeries[] = [];
  q.locations.forEach((loc, i) => {
    const raw = raws[i]!;
    const times = hoursOf(raw, loc.id, problems);
    if (!times) return;
    checkElevation(raw, loc, problems);
    const members: EnsembleSeries['members'] = {};
    for (const variable of q.variables) {
      const keys = Object.keys(raw.hourly ?? {})
        .filter((k) => k.startsWith(`${variable}_member`))
        .sort();
      const label = `${loc.id}: ${variable} ensemble`;
      members[variable] = [
        reportedColumn(raw, variable, times.length, `${label} control`, problems),
        ...keys.map((k) => reportedColumn(raw, k, times.length, `${label} ${k.slice(variable.length + 1)}`, problems)),
      ];
      if (keys.length === 0) problems.push(`${label} has no members`);
    }
    series.push({ id: loc.id, times, members });
  });
  // Ensembles get no coverage check yet (#102): every gap is a problem.
  return { series, problems, coverage: [] };
}
