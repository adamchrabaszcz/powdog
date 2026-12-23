// Which EAWS micro-region a point lies in (#272, ADR 0021), from the region files of
// gitlab.com/eaws/eaws-regions (`<feed>_micro-regions.geojson.json`), so code finds a spot's
// bulletin region, never a guess. No I/O: the caller reads the files.

import type { AvalancheRegion } from './spots.ts';

/** [lon, lat], GeoJSON's order. */
export type Position = [number, number];
/** The outer ring first, then its holes. */
export type PolygonRings = Position[][];

/** The bit of a region file's feature this reads. */
export interface RegionFeature {
  properties: {
    /** The micro-region's id, e.g. "AT-07-22". */
    id: string;
    /** From this day on (inclusive, YYYY-MM-DD); absent or null: always. */
    start_date?: string | null;
    /** Until this day (exclusive, YYYY-MM-DD; the next region's start); absent or null: still valid. */
    end_date?: string | null;
  };
  geometry: { type: 'Polygon'; coordinates: PolygonRings } | { type: 'MultiPolygon'; coordinates: PolygonRings[] } | null;
}

/** One region file: its feed (the file's prefix, the catalogue's `avalanche.feed`) and its features. */
export interface RegionFeed {
  feed: string;
  features: RegionFeature[];
}

/** Whether a region is in use on `date` (YYYY-MM-DD): regions are split and renamed over the seasons. */
export function validOn(feature: RegionFeature, date: string): boolean {
  const { start_date: start, end_date: end } = feature.properties;
  return (!start || start <= date) && (!end || date < end);
}

/** Ray casting: whether a point is inside one ring (its edges' crossings to the east are odd). */
function inRing(lon: number, lat: number, ring: Position[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Whether a point is inside a polygon: in its outer ring, in none of its holes. Also the land cover's (#273, `spot-verify/ground.ts`). */
export function inPolygon(lon: number, lat: number, [outer, ...holes]: PolygonRings): boolean {
  return !!outer && inRing(lon, lat, outer) && !holes.some((hole) => inRing(lon, lat, hole));
}

function contains(geometry: RegionFeature['geometry'], lon: number, lat: number): boolean {
  if (!geometry) return false;
  if (geometry.type === 'Polygon') return inPolygon(lon, lat, geometry.coordinates);
  return geometry.coordinates.some((polygon) => inPolygon(lon, lat, polygon));
}

/** The micro-region valid on `date` that holds the point, the first in the feeds' order; null where none does. */
export function regionAt(point: { lat: number; lon: number }, feeds: RegionFeed[], date: string): AvalancheRegion | null {
  for (const { feed, features } of feeds) {
    const hit = features.find((f) => validOn(f, date) && contains(f.geometry, point.lon, point.lat));
    if (hit) return { feed, region: hit.properties.id };
  }
  return null;
}
