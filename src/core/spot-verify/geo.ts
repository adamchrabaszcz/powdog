// The bits of geometry the spot verifiers share (#273): metres, bearings, a point moved along one, and which
// of the catalogue's 8 sides a bearing faces. No I/O.

import type { Exposure } from '../spots.ts';
import { distanceKm } from '../stations.ts';

export interface Point {
  lat: number;
  lon: number;
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export const metres = (a: Point, b: Point) => distanceKm(a, b) * 1000;

/** The initial bearing from `a` to `b`, degrees clockwise from north, 0–360. */
export function bearing(a: Point, b: Point): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** The point `m` metres from `p` on a bearing, on a sphere of the earth's radius (6371 km, as `distanceKm`). */
export function destination(p: Point, bearingDeg: number, m: number): Point {
  const d = m / 6_371_000;
  const lat1 = rad(p.lat);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(rad(bearingDeg)));
  const lon2 = rad(p.lon) + Math.atan2(Math.sin(rad(bearingDeg)) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: deg(lat2), lon: deg(lon2) };
}

/** The 8 sides, clockwise from north: the schema's exposures without "flat". */
export const SIDES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const satisfies readonly Exposure[];
export type Side = (typeof SIDES)[number];

/** The side a bearing faces: the nearest of the 8, each 45° wide. */
export const sideOf = (bearingDeg: number): Side => SIDES[Math.round((((bearingDeg % 360) + 360) % 360) / 45) % 8]!;
