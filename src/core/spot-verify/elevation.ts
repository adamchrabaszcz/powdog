// Open-Meteo's elevation API for the spot verifiers (#273): heights at many points, at most 100 a call. No I/O.

import type { Point } from './geo.ts';

export const ELEVATION_URL = 'https://api.open-meteo.com/v1/elevation';
/** The source table's name for it: the check column links the height at the point (#301). */
export const ELEVATION_SOURCE = "Open-Meteo's elevation API";
/** The most coordinates one call takes. */
export const ELEVATION_MAX_POINTS = 100;

const round = (x: number) => Math.round(x * 1e5) / 1e5;

/** One URL per 100 points, in order. */
export function elevationUrls(points: Point[]): string[] {
  const urls: string[] = [];
  for (let i = 0; i < points.length; i += ELEVATION_MAX_POINTS) {
    const chunk = points.slice(i, i + ELEVATION_MAX_POINTS);
    urls.push(`${ELEVATION_URL}?latitude=${chunk.map((p) => round(p.lat)).join(',')}&longitude=${chunk.map((p) => round(p.lon)).join(',')}`);
  }
  return urls;
}

/** One call's heights, m, as many as it asked for; null when the answer isn't that. */
export function parseElevation(json: unknown, count: number): (number | null)[] | null {
  const values = (json as { elevation?: unknown } | null)?.elevation;
  if (!Array.isArray(values) || values.length !== count) return null;
  return values.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : null));
}
