// OpenStreetMap through Overpass for a new spot (#273, ADR 0022): one query per check (fair use), its answer read
// into what the verifiers need: the protected areas at the point (dogs), base candidates (a touring base),
// the pistes (a lift spot's sides) and the land cover (ground). No I/O: the command line posts the query.

import type { PolygonRings, Position } from '../avalanche-region.ts';
import type { Point } from './geo.ts';
import type { SpotVerifySettings } from './settings.ts';

export const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
/** The source table's name for it: the API's address opens nothing, the check column links the map (#301). */
export const OSM_SOURCE = 'OpenStreetMap (Overpass)';
/** Where an OpenStreetMap object is shown, for the source table. */
export const osmUrl = (ref: string) => `https://www.openstreetmap.org/${ref}`;
/** The credit ODbL asks for, wherever OpenStreetMap's data is used. */
export const OSM_CREDIT = '© OpenStreetMap contributors (ODbL)';
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

/** A national park or protected area the point lies in: its OSM object ("relation/123"), its name. */
export interface OsmArea {
  ref: string;
  name: string;
}

export const BASE_KINDS = ['trailhead', 'parking', 'village', 'hamlet', 'town'] as const;
export type BaseKind = (typeof BASE_KINDS)[number];

export interface BaseCandidate extends Point {
  ref: string;
  kind: BaseKind;
  name: string | null;
}

/** A downhill piste drawn as a line: its points in order. */
export interface PisteWay {
  ref: string;
  line: Point[];
}

/** The land cover the ground reads: glacier, rock (scree, bare rock), scrub (dwarf pine), grass (meadows, heath), piste areas. */
export const COVERS = ['glacier', 'rock', 'scrub', 'grass', 'piste'] as const;
export type Cover = (typeof COVERS)[number];

export interface CoverShape {
  ref: string;
  cover: Cover;
  /** Each outer ring with every inner ring of its object as holes. */
  polygons: PolygonRings[];
}

export interface OsmData {
  areas: OsmArea[];
  bases: BaseCandidate[];
  pistes: PisteWay[];
  cover: CoverShape[];
}

/** What a query asks for: the base candidates only without LiftRadar's bottom, the pistes only for a lift spot. */
export interface OverpassParts {
  base: boolean;
  pistes: boolean;
}

const NATURAL = 'scree|bare_rock|glacier|scrub|grassland|heath';
const LANDUSE = 'meadow|grass';

/** The one query: areas at the point (`is_in`), then base candidates, pistes and land cover around it. */
export function overpassQuery(p: Point, parts: OverpassParts, s: Pick<SpotVerifySettings, 'baseWithinKm' | 'pisteRadiusM' | 'groundRadiusM'>): string {
  const at = `${p.lat},${p.lon}`;
  const around = (m: number) => `(around:${Math.round(m)},${at})`;
  const base = around(s.baseWithinKm * 1000);
  const ground = around(s.groundRadiusM);
  return [
    '[out:json][timeout:25];',
    `is_in(${at})->.in;`,
    'area.in["boundary"~"^(national_park|protected_area)$"];',
    'out tags;',
    ...(parts.base
      ? [`(node${base}["highway"="trailhead"];nwr${base}["amenity"="parking"];node${base}["place"~"^(village|hamlet|town)$"];);`, 'out center tags;']
      : []),
    ...(parts.pistes ? [`way${around(s.pisteRadiusM)}["piste:type"="downhill"];`, 'out geom;'] : []),
    `(way${ground}["natural"~"^(${NATURAL})$"];relation${ground}["natural"~"^(${NATURAL})$"];` +
      `way${ground}["landuse"~"^(${LANDUSE})$"];relation${ground}["landuse"~"^(${LANDUSE})$"];` +
      `way${ground}["piste:type"="downhill"]["area"="yes"];);`,
    'out geom;',
  ].join('\n');
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const tagsOf = (e: Record<string, unknown>): Record<string, string> =>
  isObject(e.tags) ? Object.fromEntries(Object.entries(e.tags).filter((t): t is [string, string] => typeof t[1] === 'string')) : {};

/** An Overpass area's id is its object's id plus 3600000000 for a relation, 2400000000 for a way. */
function areaRef(id: number): string | null {
  if (id >= 3_600_000_000) return `relation/${id - 3_600_000_000}`;
  if (id >= 2_400_000_000) return `way/${id - 2_400_000_000}`;
  return null;
}

function baseKind(tags: Record<string, string>): BaseKind | null {
  if (tags.highway === 'trailhead') return 'trailhead';
  if (tags.amenity === 'parking') return 'parking';
  const place = tags.place;
  return place === 'village' || place === 'hamlet' || place === 'town' ? place : null;
}

function coverOf(tags: Record<string, string>): Cover | null {
  const n = tags.natural;
  if (n === 'glacier') return 'glacier';
  if (n === 'scree' || n === 'bare_rock') return 'rock';
  if (n === 'scrub') return 'scrub';
  if (n === 'grassland' || n === 'heath' || tags.landuse === 'meadow' || tags.landuse === 'grass') return 'grass';
  if (tags['piste:type'] === 'downhill' && tags.area === 'yes') return 'piste';
  return null;
}

const pointsOf = (v: unknown): Point[] =>
  (Array.isArray(v) ? v : []).flatMap((q) => (isObject(q) && isNumber(q.lat) && isNumber(q.lon) ? [{ lat: q.lat, lon: q.lon }] : []));
const ring = (pts: Point[]): Position[] => pts.map((q) => [q.lon, q.lat]);
const same = (a: Position | undefined, b: Position | undefined) => !!a && !!b && a[0] === b[0] && a[1] === b[1];

/**
 * Closed rings from a multipolygon's member ways, which may be split: each joined end to end (turned round where
 * needed) until it closes. A piece that never closes is left out.
 */
export function joinRings(lines: Position[][]): Position[][] {
  const left = lines.filter((l) => l.length >= 2).map((l) => [...l]);
  const rings: Position[][] = [];
  while (left.length) {
    let current = left.shift()!;
    for (let grew = true; grew && !same(current[0], current.at(-1)); ) {
      grew = false;
      for (let i = 0; i < left.length; i++) {
        const next = left[i]!;
        const end = current.at(-1);
        if (same(end, next[0])) current = [...current, ...next.slice(1)];
        else if (same(end, next.at(-1))) current = [...current, ...[...next].reverse().slice(1)];
        else continue;
        left.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (current.length >= 4 && same(current[0], current.at(-1))) rings.push(current);
  }
  return rings;
}

function polygonsOf(e: Record<string, unknown>): PolygonRings[] {
  if (e.type === 'way') {
    const r = ring(pointsOf(e.geometry));
    return r.length >= 4 && same(r[0], r.at(-1)) ? [[r]] : [];
  }
  const members = (Array.isArray(e.members) ? e.members : []).filter(isObject);
  const byRole = (role: string) => joinRings(members.filter((m) => m.type === 'way' && (m.role || 'outer') === role).map((m) => ring(pointsOf(m.geometry))));
  const inner = byRole('inner');
  return byRole('outer').map((outer) => [outer, ...inner]);
}

/** Overpass's answer read; null when it isn't one (no `elements`). Elements it can't read are left out. */
export function parseOverpass(json: unknown): OsmData | null {
  if (!isObject(json) || !Array.isArray(json.elements)) return null;
  const data: OsmData = { areas: [], bases: [], pistes: [], cover: [] };
  for (const e of json.elements) {
    if (!isObject(e) || !isNumber(e.id) || typeof e.type !== 'string') continue;
    const tags = tagsOf(e);
    if (e.type === 'area') {
      const ref = areaRef(e.id);
      if (ref) data.areas.push({ ref, name: tags.name ?? ref });
      continue;
    }
    const ref = `${e.type}/${e.id}`;
    const kind = baseKind(tags);
    const at = isNumber(e.lat) && isNumber(e.lon) ? { lat: e.lat, lon: e.lon } : isObject(e.center) && isNumber(e.center.lat) && isNumber(e.center.lon) ? { lat: e.center.lat, lon: e.center.lon } : null;
    if (kind && at) data.bases.push({ ref, kind, name: tags.name ?? null, ...at });
    const cover = coverOf(tags);
    if (cover) {
      const polygons = polygonsOf(e);
      if (polygons.length) data.cover.push({ ref, cover, polygons });
    } else if (e.type === 'way' && tags['piste:type'] === 'downhill') {
      const line = pointsOf(e.geometry);
      if (line.length >= 2) data.pistes.push({ ref, line });
    }
  }
  return data;
}
