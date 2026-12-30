// A loop's facts for its card (#337, ADR 0024): its top (named after the highest peak, hut or lift top near its
// descent's first metres), its bottom (a settlement or hut near its base, else its car park), the stream its
// descent goes down and the marked trail its ride-out follows, which tells twins apart (#426), the climb,
// the steepest terrain under the descent, the sides it faces, the park zones its lines cross with their dog rules,
// and its avalanche region. Every number from the terrain and the lines the file carries. No I/O.

import { type RegionFeed, inPolygon, regionAt } from '../avalanche-region.ts';
import { sideOf, type Side } from '../spot-verify/geo.ts';
import type { DogRules } from '../spot-verify/dogs.ts';
import type { AvalancheRegion, DogRule } from '../spots.ts';
import { distanceKm } from '../stations.ts';
import type { Base } from './bases.ts';
import { lengthM, lineDistanceM, metresBetween } from './geometry.ts';
import type { TrailColour } from './osm.ts';
import { type Terrain, aspectDeg, slopeAt, xOf, yOf } from './grid.ts';
import type { LatLon, LonLat } from './types.ts';

/** A park zone the model knows: its OSM object, name, `protection_title`, its rule, and its polygons (outer ring, then holes). */
export interface ParkZone {
  osm: string;
  name: string | null;
  protectionTitle: string | null;
  /** The rule away from marked routes (`parkZoneRule`). */
  rule: string;
  polygons: LonLat[][][];
}

export interface ZoneCrossed {
  osm: string;
  name: string | null;
  protection_title: string | null;
  rule: string;
  dogs: DogRule;
}

/**
 * The steepest terrain under a line, degrees, rounded (#346): the highest slope the terrain stays at or above over
 * `stretchM` of the line (the whole line when shorter), not at one point, so a lone cliff cell beside the line doesn't
 * count; never less than the line's own steepest `grade` (`grades`), so it never reads softer than the line; and never
 * less than the highest of the steep `classesDeg` any point's slope reaches, so it never reads a class below a steep
 * band the map and profile show under the line (a lone 67° cell reads 40°, the top class). The line's points close
 * together, as a track's are (every `lines.densifyM`).
 */
export function steepestDeg(t: Terrain, line: readonly LonLat[], stretchM: number, grade: readonly number[] = [], classesDeg: readonly number[] = []): number {
  const slope = line.map((p) => slopeAt(t, p[0], p[1]));
  // the highest steep class any point reaches, at least its degrees as `steepMask` draws it: the band under the line
  const top = slope.reduce((a, v) => Math.max(a, v), 0);
  const reached = classesDeg.reduce((a, deg) => (top >= deg ? Math.max(a, deg) : a), 0);
  const along = [0];
  for (let k = 1; k < line.length; k++) along.push(along[k - 1]! + metresBetween(line[k - 1]!, line[k]!));
  let held = 0;
  for (let i = 0; i < line.length; i++) {
    // the stretch from point i on: its lowest slope, once it reaches `stretchM`; the whole line's when the line is shorter
    let low = slope[i]!;
    let j = i;
    while (j < line.length - 1 && along[j]! - along[i]! < stretchM) low = Math.min(low, slope[++j]!);
    if (along[j]! - along[i]! < stretchM && i > 0) break;
    held = Math.max(held, low);
  }
  return Math.round(grade.reduce((a, g) => Math.max(a, g), Math.max(held, reached)));
}

/** The sides a line's terrain faces, by the share of its length; those from `minShare` up, the biggest first. */
export function aspects(t: Terrain, line: readonly LonLat[], minShare: number): Side[] {
  const bySide = new Map<Side, number>();
  let total = 0;
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1]!;
    const b = line[k]!;
    const m = metresBetween(a, b);
    const mid: LonLat = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const x = Math.min(t.w - 1, Math.max(0, Math.round(xOf(t, mid[0]))));
    const y = Math.min(t.h - 1, Math.max(0, Math.round(yOf(t, mid[1]))));
    const deg = aspectDeg(t, x, y);
    total += m;
    if (deg === null) continue;
    const side = sideOf(deg);
    bySide.set(side, (bySide.get(side) ?? 0) + m);
  }
  if (!total) return [];
  return [...bySide]
    .filter(([, m]) => m / total >= minShare)
    .sort((a, b) => b[1] - a[1])
    .map(([side]) => side);
}

/** The park zones any of the lines' points lie in, each once, with its dog rule from config/dog-rules.json. */
export function zonesCrossed(lines: readonly (readonly LonLat[])[], zones: ParkZone[], rules: DogRules): ZoneCrossed[] {
  const hit = zones.filter((z) => lines.some((l) => l.some(([lon, lat]) => z.polygons.some((p) => inPolygon(lon, lat, p)))));
  return hit.map((z) => ({ osm: z.osm, name: z.name, protection_title: z.protectionTitle, rule: z.rule, dogs: rules.rules.find((r) => r.osm === z.osm)?.dogs ?? 'unknown' }));
}

/** The kinds of place a top is named after, the best first (#345). */
export const PLACE_KINDS = ['peak', 'hut', 'lift'] as const;
/** The kinds of place a loop's bottom is named after, the nearest of either (#426): a settlement (`village`) or a hut. */
export const BOTTOM_KINDS = ['village', 'hut'] as const;
/** A top's kinds, and `village`: a village, hamlet, locality or lone dwelling, only ever a bottom (#426). */
export type PlaceKind = (typeof PLACE_KINDS)[number] | (typeof BOTTOM_KINDS)[number];

/** A named place: a peak, a hut, a lift's top ("top of <its name>") or a settlement, with the terrain's height there, m. */
export interface NamedPlace extends LatLon {
  name: string;
  kind: PlaceKind;
  ele: number;
}

/** A named stream or river, the valley a loop's descent goes down (#426). */
export interface NamedLine {
  name: string;
  line: LonLat[];
}

/** A marked hiking route: its name and colour (`trailColour`), and its member ways; twins are told apart by it (#426). */
export interface NamedRoute {
  name: string | null;
  colour: TrailColour | null;
  lines: LonLat[][];
}

/** Which of the places in reach names a thing: the nearest, or the highest (#426); a tie the nearer, then by name. */
export type PlacePick = 'nearest' | 'highest';

/** The name of the place within `withinM` of any of the points that `pick` chooses, else null. */
function pickName(points: readonly LatLon[], places: readonly (LatLon & { name: string; ele?: number })[], withinM: number, pick: PlacePick): string | null {
  let best: { name: string; ele: number; m: number } | null = null;
  for (const q of places) {
    const m = Math.min(...points.map((p) => distanceKm(p, q) * 1000));
    if (!(m <= withinM)) continue;
    const c = { name: q.name, ele: q.ele ?? 0, m };
    const higher = pick === 'highest' ? c.ele - (best?.ele ?? 0) : 0;
    if (!best || higher > 0 || (higher === 0 && (c.m < best.m || (c.m === best.m && c.name < best.name)))) best = c;
  }
  return best?.name ?? null;
}

/**
 * The name of a place within `withinM` of any of the points, else null: of `kinds`, the best first (a peak before a
 * hut before a lift's top, #345), then of the best kind there is the highest (a top, #426: the highest stays the
 * same when the descent's start moves), or the nearest.
 */
export function nameNearLine(points: readonly LatLon[], places: readonly NamedPlace[], withinM: number, kinds: readonly PlaceKind[] = PLACE_KINDS, pick: PlacePick = 'highest'): string | null {
  for (const kind of kinds) {
    const name = pickName(points, places.filter((q) => q.kind === kind), withinM, pick);
    if (name !== null) return name;
  }
  return null;
}

/** The name of a place within `withinM` of a point, else null: `nameNearLine` for one point, the nearest of the best kind. */
export const nameNear = (p: LatLon, places: readonly NamedPlace[], withinM: number) => nameNearLine([p], places, withinM, PLACE_KINDS, 'nearest');

/** The point halfway along a line by its length. */
export function lineMiddle(line: readonly LonLat[]): LatLon {
  const half = lengthM(line) / 2;
  let along = 0;
  for (let k = 1; k < line.length; k++) {
    const [a, b] = [line[k - 1]!, line[k]!];
    const m = metresBetween(a, b);
    if (along + m >= half) {
      const f = m > 0 ? (half - along) / m : 0;
      return { lon: a[0] + (b[0] - a[0]) * f, lat: a[1] + (b[1] - a[1]) * f };
    }
    along += m;
  }
  return { lon: line[0]![0], lat: line[0]![1] };
}

/**
 * The stream a descent goes down (#426): the named stream or river whose line passes within `withinM` of the
 * descent's middle, the nearest (a tie: by name); else null. Measured to the line, not its points, so a stream mapped
 * with few points counts the same. Every loop's name carries it: it belongs to the line, so it stays when a twin comes
 * or goes.
 */
export function streamNear(descent: readonly LonLat[], streams: readonly NamedLine[], withinM: number): string | null {
  const mid = lineMiddle(descent);
  let best: { name: string; d: number } | null = null;
  for (const s of streams) {
    if (!s.line.length) continue;
    const d = lineDistanceM([mid.lon, mid.lat], s.line);
    if (d <= withinM && (!best || d < best.d || (d === best.d && s.name < best.name))) best = { name: s.name, d };
  }
  return best?.name ?? null;
}

/**
 * The marked trail a ride-out follows (#426), "red trail", or a route without a colour by its name: of the hiking
 * routes, the one with most of the ride-out's points within `withinM` of its ways (a tie: the first), at least
 * `minShare` of them; else null, and null for that route without a colour or a name.
 */
export function rideOutTrail(rideOut: readonly LonLat[], routes: readonly NamedRoute[], withinM: number, minShare = 1 / 3): string | null {
  let best: NamedRoute | null = null;
  let most = 0;
  for (const r of routes) {
    const n = rideOut.filter((p) => r.lines.some((l) => l.length && lineDistanceM(p, l) <= withinM)).length;
    if (n > most) [best, most] = [r, n];
  }
  if (!best || most < minShare * rideOut.length) return null;
  return best.colour ? `${best.colour} trail` : best.name;
}

/**
 * The points of a descent's first `spanM` metres, the last cut where the span ends (#426): its top's name is looked
 * for along it, not at its first point only, which moves tens of metres between rebuilds and flips between neighbours.
 */
export function descentStart(line: readonly LonLat[], spanM: number): LatLon[] {
  const out: LatLon[] = line.length ? [{ lon: line[0]![0], lat: line[0]![1] }] : [];
  let along = 0;
  for (let k = 1; k < line.length; k++) {
    const [a, b] = [line[k - 1]!, line[k]!];
    const m = metresBetween(a, b);
    if (along + m >= spanM) {
      const f = m > 0 ? (spanM - along) / m : 0;
      out.push({ lon: a[0] + (b[0] - a[0]) * f, lat: a[1] + (b[1] - a[1]) * f });
      break;
    }
    along += m;
    out.push({ lon: b[0], lat: b[1] });
  }
  return out;
}

/**
 * A loop's bottom (#426): the nearest settlement or hut within `withinM` of its base; else, for a car-park base, the
 * first of its car parks with a name, in the base's own order (never the busiest, which moves with the runs); else
 * null. A lift base's places are its lifts' bottom stations, named after the lifts: never a bottom. A place called
 * like the loop's `top` is skipped (a hut is both a top and a bottom kind, and a peak's hut often shares its name),
 * so a loop is never "Example Hut – Example Hut".
 */
export function bottomName(base: Pick<Base, 'lat' | 'lon' | 'mode' | 'places'>, places: readonly NamedPlace[], withinM: number, top: string | null = null): string | null {
  const near = pickName([base], places.filter((q) => (BOTTOM_KINDS as readonly string[]).includes(q.kind) && q.name !== top), withinM, 'nearest');
  if (near !== null || base.mode !== 'split') return near;
  return base.places.find((p) => p.name && p.name !== top)?.name ?? null;
}

/**
 * The loop's avalanche region: the EAWS micro-region at its top when the region files are given (the same lookup a
 * spot request uses, `avalanche-region.ts`), else the spot's own from the catalogue.
 */
export function avalancheOf(top: LatLon, spotRegion: AvalancheRegion | null, regions?: { feeds: RegionFeed[]; date: string }): AvalancheRegion | null {
  return regions ? (regionAt(top, regions.feeds, regions.date) ?? spotRegion) : spotRegion;
}
