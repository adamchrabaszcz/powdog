// Measured snow depth (#234, ADR 0017): the stations in config/stations.json, each source's answer read into
// readings, and the latest usable one per spot and height. A station that anchors a height resets our snowpack
// there (picks/days.ts); one that checks is only shown next to our depth. Plain TypeScript, no I/O: the
// collector fetches, this reads.

import { DEFAULT_SCORING, type ScoringSettings } from './scoring/settings.ts';
import type { Spot } from './spots.ts';

/** Where a reading comes from: SYNOP via OGIMET, ČHMÚ's open data, GeoSphere Austria. */
export const STATION_SOURCES = ['synop', 'chmi', 'geosphere'] as const;
/** Which of a spot's heights a station stands for. */
export const HEIGHTS = ['top', 'base'] as const;
/** An anchor resets our snowpack at its height; a check is only shown. */
export const STATION_ROLES = ['anchor', 'check'] as const;
export type StationSource = (typeof STATION_SOURCES)[number];
export type Height = (typeof HEIGHTS)[number];
export type StationRole = (typeof STATION_ROLES)[number];

/** One station in the catalogue, for one spot's height. Coordinates and height from the source's own metadata. */
export interface Station {
  spotId: string;
  height: Height;
  role: StationRole;
  source: StationSource;
  /** The source's own id: the WMO number (SYNOP, GeoSphere) or the WIGOS id (ČHMÚ). */
  stationId: string;
  name: string;
  elevM: number;
  lat: number;
  lon: number;
}

export interface StationCatalogue {
  stations: Station[];
}

/** Every field of a station, checked against the schema's properties in the tests. */
export const STATION_FIELDS = ['spotId', 'height', 'role', 'source', 'stationId', 'name', 'elevM', 'lat', 'lon'] as const satisfies readonly (keyof Station)[];

// Compile-time check the other way round: a field added to `Station` but not to the list fails here.
type MissingFromList = Exclude<keyof Station, (typeof STATION_FIELDS)[number]>;
const _everyFieldListed: [MissingFromList] extends [never] ? true : MissingFromList = true;
void _everyFieldListed;

/** ADR 0017's siting rule: an anchor stands within this distance of the spot, km… */
export const ANCHOR_MAX_KM = 15;
/** …and this close to the height it anchors, m. */
export const ANCHOR_MAX_GAP_M = 150;

/** The distance between two points on the earth, km (haversine). */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/**
 * Problems the schema can't see: a station for a spot the catalogue hasn't got, an anchor outside the siting
 * rule (`ANCHOR_MAX_KM` from the spot, `ANCHOR_MAX_GAP_M` from its height), two anchors for one height.
 */
export function stationProblems(catalogue: StationCatalogue, spots: Spot[]): string[] {
  const byId = new Map(spots.map((s) => [s.id, s]));
  const anchors = new Set<string>();
  const problems: string[] = [];
  for (const st of catalogue.stations) {
    const spot = byId.get(st.spotId);
    if (!spot) {
      problems.push(`${st.name}: no spot ${st.spotId}`);
      continue;
    }
    if (st.role !== 'anchor') continue;
    const key = `${st.spotId} ${st.height}`;
    if (anchors.has(key)) problems.push(`${key}: two anchors`);
    anchors.add(key);
    const km = distanceKm(spot, st);
    if (km > ANCHOR_MAX_KM) problems.push(`${key}: ${st.name} is ${km.toFixed(1)} km away`);
    const gap = st.elevM - (st.height === 'top' ? spot.topElevationM : spot.baseElevationM);
    if (Math.abs(gap) > ANCHOR_MAX_GAP_M) problems.push(`${key}: ${st.name} is ${gap} m from the ${st.height}`);
  }
  return problems;
}

/** One measurement as a source gives it: the depth, cm, and when, an ISO UTC instant. */
export interface Measured {
  depthCm: number;
  at: string;
}

/** A source's answer read: station id → its measurements. */
export type MeasuredByStation = Record<string, Measured[]>;

/** A reading as the run carries it: which station, its depth and when. */
export interface StationReading {
  source: StationSource;
  stationId: string;
  name: string;
  elevM: number;
  depthCm: number;
  /** When it was measured, ISO UTC. */
  at: string;
}

/** The reading picked for a spot's height, and what the station is there for. */
export interface StationPick extends StationReading {
  role: StationRole;
}

/**
 * A reading as shown (#234): whether it anchors our snowpack, and, for an anchor too far from our own depth to
 * trust (`stations.maxAnchorGapCm`: a drift, a sensor reading wrong), `far`.
 */
export interface StationNote extends StationPick {
  anchored: boolean;
  far?: true;
}

export type ByHeight<T> = Partial<Record<Height, T>>;
/** Spot id → the reading picked per height; a height without a usable one isn't there. */
export type StationPicks = Record<string, ByHeight<StationPick>>;
/** Spot id → the readings per height as shown, in the run's optional `stations`. */
export type StationNotes = Record<string, ByHeight<StationNote>>;

const iso = (at: string) => new Date(at).toISOString();
const SYNOP_LINE = /^(\d{5}),(\d{4}),(\d{2}),(\d{2}),(\d{2}),(\d{2}),(.*)$/;
/** Section 333's snow depth group: 4, the ground's state (or /), then three digits. */
const SNOW_GROUP = /^4[0-9/]\d{3}$/;

/**
 * Snow depth from one SYNOP report, cm: group `4E'sss` in section 333 (between " 333 " and the next " 555 ", or
 * the end). 001–996 is the depth; 997 (under 0.5 cm) and 998 (patches) are 0; 999 (can't be measured), a
 * malformed group or none at all are no reading: a missing group is never 0. The groups come in the order of
 * their first digit, so a 4 after a higher one (the radiation groups after 55SSS) isn't the depth.
 */
export function synopSnowCm(report: string): number | null {
  const body = ` ${report.replace(/=+\s*$/, '')} `;
  const start = body.indexOf(' 333 ');
  if (start < 0) return null;
  const end = body.indexOf(' 555 ', start + 4);
  for (const g of body.slice(start + 5, end < 0 ? undefined : end).trim().split(/\s+/)) {
    if (g[0]! > '4') return null;
    if (g[0] !== '4') continue;
    if (!SNOW_GROUP.test(g)) return null;
    const sss = Number(g.slice(2));
    return sss === 999 || sss === 0 ? null : sss >= 997 ? 0 : sss;
  }
  return null;
}

/**
 * OGIMET's SYNOP lines ("WMO,YYYY,MM,DD,HH,mm,AAXX …=="): the 06 UTC reports only, where snow depth is given.
 * A station with several 06 UTC lines for a date takes the last one's; anything else in the text is skipped.
 */
export function parseSynop(text: string): MeasuredByStation {
  const byStation = new Map<string, Map<string, number | null>>();
  for (const line of text.split(/\r?\n/)) {
    const m = SYNOP_LINE.exec(line.trim());
    if (!m || m[5] !== '06' || m[6] !== '00') continue;
    const dates = byStation.get(m[1]!) ?? new Map<string, number | null>();
    dates.set(`${m[2]}-${m[3]}-${m[4]}T06:00:00Z`, synopSnowCm(m[7]!));
    byStation.set(m[1]!, dates);
  }
  return Object.fromEntries(
    [...byStation].map(([id, dates]) => [id, [...dates].flatMap(([at, cm]) => (cm === null ? [] : [{ depthCm: cm, at: iso(at) }]))]),
  );
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isDepth = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isTime = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));

/**
 * ČHMÚ's daily file for a station and month: rows [station, element, "06:00", time, value, flag, quality], the
 * total snow depth (`SCE`) only, a value a finite number of 0 or more, at the row's own time. null when the
 * answer isn't such a file.
 */
export function parseChmiDaily(json: unknown): MeasuredByStation | null {
  const data = isObject(json) && isObject(json.data) && isObject(json.data.data) ? json.data.data : null;
  if (!data || !Array.isArray(data.values)) return null;
  const out: MeasuredByStation = {};
  for (const row of data.values as unknown[]) {
    if (!Array.isArray(row) || row[1] !== 'SCE' || typeof row[0] !== 'string' || !isTime(row[3]) || !isDepth(row[4])) continue;
    (out[row[0]] ??= []).push({ depthCm: row[4], at: iso(row[3]) });
  }
  return out;
}

/**
 * GeoSphere's current values: per feature its station and `SCHNEE`'s first value, cm, at the first timestamp;
 * a null value is no reading. null when the answer isn't such a file.
 */
export function parseGeosphere(json: unknown): MeasuredByStation | null {
  if (!isObject(json) || !Array.isArray(json.timestamps) || !Array.isArray(json.features)) return null;
  const at = json.timestamps[0];
  if (!isTime(at)) return null;
  const out: MeasuredByStation = {};
  for (const f of json.features as unknown[]) {
    const p = isObject(f) && isObject(f.properties) ? f.properties : null;
    const snow = p && isObject(p.parameters) && isObject(p.parameters.SCHNEE) ? p.parameters.SCHNEE : null;
    const value = snow && Array.isArray(snow.data) ? snow.data[0] : null;
    if (!p || (typeof p.station !== 'string' && typeof p.station !== 'number') || !isDepth(value)) continue;
    out[String(p.station)] = [{ depthCm: value, at: iso(at) }];
  }
  return out;
}

/**
 * The latest usable measurement at `now` (ms): measured by then and at most `stations.maxReadingAgeDays` before.
 * An older one, or one from the future, isn't used: a stale reading is simply absent, never shown as current.
 */
export function latestUsable(measured: Measured[] | undefined, now: number, s: ScoringSettings = DEFAULT_SCORING): Measured | null {
  const maxAge = s.stations.maxReadingAgeDays * 86_400_000;
  let best: Measured | null = null;
  for (const m of measured ?? []) {
    const t = Date.parse(m.at);
    if (t <= now && now - t <= maxAge && (!best || t > Date.parse(best.at))) best = m;
  }
  return best;
}

/**
 * Per catalogue entry, its latest usable reading (`latestUsable`), by spot and height; an anchor wins over a
 * check at the same height. A height without one stays model-only.
 */
export function pickReadings(
  catalogue: Station[],
  read: Partial<Record<StationSource, MeasuredByStation>>,
  now: number,
  s: ScoringSettings = DEFAULT_SCORING,
): StationPicks {
  const out: StationPicks = {};
  for (const st of catalogue) {
    const m = latestUsable(read[st.source]?.[st.stationId], now, s);
    if (!m || out[st.spotId]?.[st.height]?.role === 'anchor') continue;
    const { source, stationId, name, elevM, role } = st;
    (out[st.spotId] ??= {})[st.height] = { source, stationId, name, elevM, depthCm: m.depthCm, at: m.at, role };
  }
  return out;
}

/** Only the spots named, for one user's view, as `factsFor`. */
export function notesFor(table: StationNotes | undefined, spotIds: Iterable<string>): StationNotes {
  const out: StationNotes = {};
  for (const id of spotIds) if (table?.[id]) out[id] = table[id];
  return out;
}

/** Each source as it's named wherever a reading is shown. */
export const SOURCE_LABELS: Record<StationSource, string> = { synop: 'SYNOP', chmi: 'ČHMÚ', geosphere: 'GeoSphere' };

const READ_DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: DEFAULT_SCORING.daytime.timeZone });
/** "Wed 9 Dec": the local day a reading was measured, in Warsaw. */
export const readingDay = (at: string) => READ_DAY.format(new Date(at));

/** Why a reading doesn't move our depth, or null when it anchors it. */
export const notAnchoredWords = (n: StationNote) => (n.role === 'check' ? 'check only' : n.far ? 'far from our model' : null);

/**
 * A reading in words, the same in the menu bar and the report (#234): "measured 14 cm · Pec pod Sněžkou 816 m ·
 * Wed 9 Dec (SYNOP)", then " · check only" or " · far from our model" when it doesn't anchor.
 */
export function measuredWords(n: StationNote): string {
  const why = notAnchoredWords(n);
  return `measured ${n.depthCm} cm · ${n.name} ${n.elevM} m · ${readingDay(n.at)} (${SOURCE_LABELS[n.source]})${why ? ` · ${why}` : ''}`;
}

/** A spot's readings in words, the top's first, one line each: under a pick in the menu bar and the report. */
export const stationLines = (notes: ByHeight<StationNote> | undefined) => HEIGHTS.flatMap((h) => (notes?.[h] ? [measuredWords(notes[h])] : []));

/** OGIMET's SYNOP lines for a WMO block: from 06 UTC four days back to now. */
export function ogimetUrl(block: string, now: number): string {
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
  const end = new Date(now).toISOString().slice(0, 16).replace(/[-T:]/g, '');
  return `https://www.ogimet.com/cgi-bin/getsynop?block=${block}&begin=${day(now - 4 * 86_400_000)}0600&end=${end}`;
}

/** The WMO blocks (a WMO number's first two digits) of the catalogue's SYNOP stations: one OGIMET request each. */
export const synopBlocks = (stations: Station[]) => [...new Set(stations.filter((st) => st.source === 'synop').map((st) => st.stationId.slice(0, 2)))].sort();

const CHMI_DAILY = 'https://opendata.chmi.cz/meteorology/climate/recent/data/daily';
/**
 * ČHMÚ's daily files for a station: this UTC month's, and on days 1–3 also last month's (in its month's folder),
 * as its readings come 2 days behind.
 */
export function chmiUrls(wsi: string, now: number): string[] {
  const d = new Date(now);
  const month = (y: number, m: number) => `${y}${String(m + 1).padStart(2, '0')}`;
  const urls = [`${CHMI_DAILY}/dly-${wsi}-${month(d.getUTCFullYear(), d.getUTCMonth())}.json`];
  if (d.getUTCDate() <= 3) {
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1));
    urls.push(`${CHMI_DAILY}/${String(last.getUTCMonth() + 1).padStart(2, '0')}/dly-${wsi}-${month(last.getUTCFullYear(), last.getUTCMonth())}.json`);
  }
  return urls;
}

/** GeoSphere's current snow depth for the stations, in one request. */
export const geosphereUrl = (ids: string[]) =>
  `https://dataset.api.hub.geosphere.at/v1/station/current/tawes-v1-10min?parameters=SCHNEE&station_ids=${ids.join(',')}`;
