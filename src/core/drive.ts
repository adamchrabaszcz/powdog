// Drive time from the user's home base to a spot (#43). The home base is personal data (ADR 0009):
// it never sits in the repository. Plain TypeScript, no I/O: the caller reads it and passes it in.

import type { ScoringSettings } from './scoring/settings.ts';

export interface HomeBase {
  lat: number;
  lon: number;
}

/** A home base from untrusted JSON (the local file), or null when it's missing or not a place. */
export function parseHomeBase(json: unknown): HomeBase | null {
  if (typeof json !== 'object' || json === null) return null;
  const { lat, lon } = json as Record<string, unknown>;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}

const EARTH_KM = 6371;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance, km. */
export function distanceKm(a: HomeBase, b: HomeBase): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.sqrt(h));
}

/**
 * An estimate, not a route: straight-line distance × a road factor ÷ an average speed, rounded to half
 * hours, so it's shown as "about". Real routing can replace it once the Worker exists (#24).
 */
export function driveHours(home: HomeBase, spot: HomeBase, s: ScoringSettings): number {
  const hours = (distanceKm(home, spot) * s.drive.roadFactor) / s.drive.averageKmh;
  return Math.round(hours * 2) / 2;
}

/** The estimated drive to every spot, by spot id: what the personal step takes (#61). */
export function driveTable(home: HomeBase, spots: (HomeBase & { id: string })[], s: ScoringSettings): Record<string, number> {
  return Object.fromEntries(spots.map((spot) => [spot.id, driveHours(home, spot, s)]));
}
