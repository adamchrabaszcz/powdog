// What one spot's tours file is built from (#337, ADR 0024), fetched: OpenStreetMap's layers over the spot's area from
// Overpass (one query, tried again when it's busy or ran out of time) and the Copernicus GLO-30 height tiles the area
// spans, kept in a cache folder so a rebuild doesn't download 30–42 MB tiles again. `fetch`, the wait and the inflate
// come in as parameters, so the tests run without a network (ADR 0011). `tours-build.ts` builds the file from these.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OVERPASS_URL } from '../core/spot-verify/overpass.ts';
import { areaBox, mosaic, tilesFor } from '../core/tours/grid.ts';
import { type Inflate, readGeoTiff } from '../core/tours/geotiff.ts';
import { DEFAULT_TOURS } from '../core/tours/settings.ts';
import type { Box, OsmElement, Raster } from '../core/tours/types.ts';

/** Generic on purpose: Overpass's fair use asks for a client name, never a person's. */
export const TOURS_USER_AGENT = 'powdog-tours';
export const COPERNICUS_URL = 'https://copernicus-dem-30m.s3.amazonaws.com';

/** How a busy or slow server is tried again: this many tries in all, the first wait doubling each time. */
export interface RetrySettings {
  tries: number;
  firstWaitMs: number;
  /** The statuses that mean "try again": too many requests, bad gateway, unavailable, gateway timeout. */
  statuses: number[];
}
export const DEFAULT_RETRY: RetrySettings = { tries: 5, firstWaitMs: 10_000, statuses: [429, 502, 503, 504] };

/** How long one request may take, ms: Overpass runs up to its own query timeout, a tile is 30–42 MB. */
const OVERPASS_REQUEST_MS = 300_000;
const TILE_REQUEST_MS = 600_000;
/** Overpass's own limit on a query's run time, s. */
const OVERPASS_QUERY_S = 180;

/** What the fetching needs from outside, so a test can give its own. */
export interface FetchEnv {
  fetch: typeof fetch;
  /** Waits that many ms; the tests pass one that doesn't. */
  sleep: (ms: number) => Promise<void>;
  /** Node's `inflateSync` at the command line. */
  inflate: Inflate;
  /** Where the tiles are kept between runs. */
  cacheDir: string;
  retry?: RetrySettings;
}

export interface ToursFetched {
  box: Box;
  raster: Raster;
  elements: OsmElement[];
  /** The OpenStreetMap data's date, UTC ISO (Overpass's `timestamp_osm_base`). */
  osmDate: string;
}

/** One try: a value, or the reason it should be tried again; anything else is thrown and stops the spot. */
type Attempt<T> = { value: T } | { again: string };

/** Tries `attempt` until it has a value, waiting 10 s, 20 s, 40 s… between tries; the last reason is the error. */
export async function retrying<T>(what: string, env: Pick<FetchEnv, 'sleep' | 'retry'>, attempt: () => Promise<Attempt<T>>): Promise<T> {
  const { tries, firstWaitMs } = env.retry ?? DEFAULT_RETRY;
  for (let k = 0, wait = firstWaitMs; ; k++, wait *= 2) {
    const result = await attempt();
    if ('value' in result) return result.value;
    if (k + 1 >= tries) throw new Error(`${what}: ${result.again}, ${tries} tries`);
    await env.sleep(wait);
  }
}

/** The status's own failure, or null when the answer is fine. A server's own text is never quoted. */
function statusProblem(res: Response, what: string, retry: RetrySettings): Attempt<never> | null {
  if (res.ok) return null;
  if (retry.statuses.includes(res.status)) return { again: `HTTP ${res.status}` };
  throw new Error(`${what}: HTTP ${res.status}`);
}

/** The one Overpass query: everything the model and the map layers read, over the area, with geometry. */
export function toursQuery(box: Box): string {
  const b = `(${box.s},${box.w},${box.n},${box.e})`;
  return [
    `[out:json][timeout:${OVERPASS_QUERY_S}];`,
    '(',
    // lifts, stations, pistes (and the old ones, a cleared line through the forest), routes
    `  way["aerialway"]${b};`,
    `  node["aerialway"="station"]${b};`,
    `  way["piste:type"]${b};`,
    `  relation["piste:type"]${b};`,
    `  way["disused:piste:type"]${b};`,
    `  way["abandoned:piste:type"]${b};`,
    `  way["piste:abandoned"="yes"]${b};`,
    `  way["piste:status"~"^(disused|abandoned|closed)$"]${b};`,
    `  way["was:piste:type"]${b};`,
    `  relation["route"~"^(hiking|ski)$"]${b};`,
    // paths, tracks and roads (a run's way out)
    `  way["highway"~"^(path|track|footway|bridleway|primary|secondary|tertiary|unclassified|residential|service|living_street)$"]${b};`,
    // what's on the ground
    `  way["natural"~"^(wood|scrub|heath|grassland|scree|bare_rock|cliff)$"]${b};`,
    `  relation["natural"~"^(wood|scrub|heath|grassland|scree|bare_rock)$"]${b};`,
    `  way["landuse"~"^(forest|residential|meadow)$"]${b};`,
    `  relation["landuse"="forest"]${b};`,
    `  way["waterway"~"^(stream|river)$"]["name"]${b};`,
    // where people start and stop
    `  node["natural"="peak"]${b};`,
    `  node["amenity"="parking"]${b};`,
    `  way["amenity"="parking"]${b};`,
    `  node["amenity"="shelter"]${b};`,
    `  way["amenity"="shelter"]${b};`,
    `  node["place"="locality"]["name"~"budka|bouda",i]${b};`,
    `  node["tourism"~"^(alpine_hut|wilderness_hut|chalet)$"]${b};`,
    `  way["tourism"~"^(alpine_hut|wilderness_hut)$"]${b};`,
    // parks and reserves
    `  relation["boundary"~"^(protected_area|national_park)$"]${b};`,
    `  way["boundary"~"^(protected_area|national_park)$"]${b};`,
    `  relation["leisure"="nature_reserve"]${b};`,
    `  way["leisure"="nature_reserve"]${b};`,
    ');',
    'out geom;',
  ].join('\n');
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Overpass says it ran out of time or memory in a 200 answer's `remark`, with whatever it had found by then. */
const gaveUp = (json: Record<string, unknown>) => typeof json.remark === 'string' && /runtime error/i.test(json.remark);

/** OpenStreetMap's elements over the box and the data's date; throws when Overpass can't answer after its tries. */
export async function fetchOverpass(box: Box, env: FetchEnv): Promise<{ elements: OsmElement[]; osmDate: string }> {
  const retry = env.retry ?? DEFAULT_RETRY;
  const json = await retrying('Overpass', env, async (): Promise<Attempt<Record<string, unknown>>> => {
    let res: Response;
    try {
      res = await env.fetch(OVERPASS_URL, {
        method: 'POST',
        headers: { 'User-Agent': TOURS_USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: toursQuery(box) }),
        signal: AbortSignal.timeout(OVERPASS_REQUEST_MS),
      });
    } catch {
      return { again: 'no answer' };
    }
    const bad = statusProblem(res, 'Overpass', retry);
    if (bad) return bad;
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return { again: 'an answer that isn’t JSON' };
    }
    if (!isObject(body) || !Array.isArray(body.elements)) throw new Error('Overpass: an answer without elements');
    if (gaveUp(body)) return { again: 'the query ran out of time' };
    return { value: body };
  });
  const base = isObject(json.osm3s) ? json.osm3s.timestamp_osm_base : undefined;
  if (typeof base !== 'string' || Number.isNaN(Date.parse(base))) throw new Error('Overpass: no date for the data');
  // Overpass writes "2026-12-26T10:00:00Z"; kept as UTC ISO without fractions
  return { elements: json.elements as OsmElement[], osmDate: new Date(base).toISOString().slice(0, 19) + 'Z' };
}

const pad = (n: number, width: number) => String(Math.abs(n)).padStart(width, '0');

/** A 1° tile's name by its south-west corner: Copernicus's own, e.g. Copernicus_DSM_COG_10_N49_00_E019_00_DEM. */
export const tileName = (t: { lat: number; lon: number }) =>
  `Copernicus_DSM_COG_10_${t.lat < 0 ? 'S' : 'N'}${pad(t.lat, 2)}_00_${t.lon < 0 ? 'W' : 'E'}${pad(t.lon, 3)}_00_DEM`;

/** A tile's bytes, from the cache folder or downloaded into it (to a temporary name first, so a cut download never stays). */
export async function fetchTile(name: string, env: FetchEnv): Promise<Uint8Array> {
  const retry = env.retry ?? DEFAULT_RETRY;
  const file = join(env.cacheDir, `${name}.tif`);
  if (existsSync(file)) {
    const cached = readFileSync(file);
    if (cached.length > 0) return cached;
  }
  const bytes = await retrying(`tile ${name}`, env, async (): Promise<Attempt<Uint8Array>> => {
    let res: Response;
    try {
      res = await env.fetch(`${COPERNICUS_URL}/${name}/${name}.tif`, { headers: { 'User-Agent': TOURS_USER_AGENT }, signal: AbortSignal.timeout(TILE_REQUEST_MS) });
    } catch {
      return { again: 'no answer' };
    }
    const bad = statusProblem(res, `tile ${name}`, retry);
    if (bad) return bad;
    try {
      return { value: new Uint8Array(await res.arrayBuffer()) };
    } catch {
      return { again: 'a cut download' };
    }
  });
  mkdirSync(env.cacheDir, { recursive: true });
  writeFileSync(`${file}.tmp`, bytes);
  renameSync(`${file}.tmp`, file);
  return bytes;
}

/** Everything a spot's file is built from: its area, the heights over it and OpenStreetMap's layers in it. */
export async function fetchToursInputs(spot: { lat: number; lon: number }, env: FetchEnv, areaKm = DEFAULT_TOURS.areaKm): Promise<ToursFetched> {
  const box = areaBox(spot.lat, spot.lon, areaKm);
  const { elements, osmDate } = await fetchOverpass(box, env);
  const rasters: Raster[] = [];
  for (const t of tilesFor(box)) rasters.push(readGeoTiff(await fetchTile(tileName(t), env), env.inflate));
  return { box, raster: mosaic(rasters, box), elements, osmDate };
}
