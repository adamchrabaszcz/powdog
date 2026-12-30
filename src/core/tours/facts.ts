// A loop's facts for its card (#337, ADR 0024): its top (named after a peak, hut or lift top near its descent's
// first metres) and its bottom (a settlement or hut near its base, else its car park, #426), the climb,
// the steepest terrain under the descent, the sides it faces, the park zones its lines cross with their dog rules,
// and its avalanche region. Every number from the terrain and the lines the file carries. No I/O.

import { type RegionFeed, inPolygon, regionAt } from '../avalanche-region.ts';
import { sideOf, type Side } from '../spot-verify/geo.ts';
import type { DogRules } from '../spot-verify/dogs.ts';
import type { AvalancheRegion, DogRule } from '../spots.ts';
import { distanceKm } from '../stations.ts';
import type { Base } from './bases.ts';
import { metresBetween } from './geometry.ts';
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

/** The steepest terrain under a line, degrees, rounded. */
export const steepestDeg = (t: Terrain, line: readonly LonLat[]) => Math.round(line.reduce((a, p) => Math.max(a, slopeAt(t, p[0], p[1])), 0));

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

/** A named place: a peak, a hut, a lift's top ("top of <its name>") or a settlement. */
export interface NamedPlace extends LatLon {
  name: string;
  kind: PlaceKind;
}

/** The name of the place nearest any of the points, within `withinM` of it, else null. */
function nearestName(points: readonly LatLon[], places: readonly NamedPlace[], withinM: number): string | null {
  let best: string | null = null;
  let bestM = withinM;
  for (const q of places)
    for (const p of points) {
      const m = distanceKm(p, q) * 1000;
      if (m <= bestM) {
        bestM = m;
        best = q.name;
      }
    }
  return best;
}

/**
 * The name of a place within `withinM` of any of the points, else null: of `kinds`, the best first (a peak before a
 * hut before a lift's top, #345), the nearest of the best kind there is to any point.
 */
export function nameNearLine(points: readonly LatLon[], places: readonly NamedPlace[], withinM: number, kinds: readonly PlaceKind[] = PLACE_KINDS): string | null {
  for (const kind of kinds) {
    const name = nearestName(points, places.filter((q) => q.kind === kind), withinM);
    if (name !== null) return name;
  }
  return null;
}

/** The name of a place within `withinM` of a point, else null: `nameNearLine` for one point. */
export const nameNear = (p: LatLon, places: readonly NamedPlace[], withinM: number) => nameNearLine([p], places, withinM);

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
 * null. A lift base's places are its lifts' bottom stations, named after the lifts: never a bottom.
 */
export function bottomName(base: Pick<Base, 'lat' | 'lon' | 'mode' | 'places'>, places: readonly NamedPlace[], withinM: number): string | null {
  const near = nearestName([base], places.filter((q) => (BOTTOM_KINDS as readonly string[]).includes(q.kind)), withinM);
  if (near !== null || base.mode !== 'split') return near;
  return base.places.find((p) => p.name)?.name ?? null;
}

/**
 * The loop's avalanche region: the EAWS micro-region at its top when the region files are given (the same lookup a
 * spot request uses, `avalanche-region.ts`), else the spot's own from the catalogue.
 */
export function avalancheOf(top: LatLon, spotRegion: AvalancheRegion | null, regions?: { feeds: RegionFeed[]; date: string }): AvalancheRegion | null {
  return regions ? (regionAt(top, regions.feeds, regions.date) ?? spotRegion) : spotRegion;
}
