// A loop's facts for its card (#337, ADR 0024): its top (named after a peak, hut or lift top nearby), the climb,
// the steepest terrain under the descent, the sides it faces, the park zones its lines cross with their dog rules,
// and its avalanche region. Every number from the terrain and the lines the file carries. No I/O.

import { type RegionFeed, inPolygon, regionAt } from '../avalanche-region.ts';
import { sideOf, type Side } from '../spot-verify/geo.ts';
import type { DogRules } from '../spot-verify/dogs.ts';
import type { AvalancheRegion, DogRule } from '../spots.ts';
import { distanceKm } from '../stations.ts';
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
export type PlaceKind = (typeof PLACE_KINDS)[number];

/** A named place: a peak, a hut, or a lift's top ("top of <its name>"). */
export interface NamedPlace extends LatLon {
  name: string;
  kind: PlaceKind;
}

/**
 * The name of a place within `withinM` of a point, else null: a peak before a hut before a lift's top (#345), the
 * nearest of the best kind there is.
 */
export function nameNear(p: LatLon, places: NamedPlace[], withinM: number): string | null {
  for (const kind of PLACE_KINDS) {
    let best: string | null = null;
    let bestM = withinM;
    for (const q of places) {
      if (q.kind !== kind) continue;
      const m = distanceKm(p, q) * 1000;
      if (m <= bestM) {
        bestM = m;
        best = q.name;
      }
    }
    if (best !== null) return best;
  }
  return null;
}

/**
 * The loop's avalanche region: the EAWS micro-region at its top when the region files are given (the same lookup a
 * spot request uses, `avalanche-region.ts`), else the spot's own from the catalogue.
 */
export function avalancheOf(top: LatLon, spotRegion: AvalancheRegion | null, regions?: { feeds: RegionFeed[]; date: string }): AvalancheRegion | null {
  return regions ? (regionAt(top, regions.feeds, regions.date) ?? spotRegion) : spotRegion;
}
