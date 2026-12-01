// The sun on a slope (#68): which way a slope faces changes how much sun warms its snow. Pure maths
// from the place and the time (no data), plus the cloud cover the forecast already has.

import type { Exposure } from '../spots.ts';

/** The direction each exposure faces, degrees clockwise from north; flat has none. */
const FACING: Record<Exclude<Exposure, 'flat'>, number> = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export interface SunPosition {
  /** Degrees above the horizon; negative at night. */
  elevationDeg: number;
  /** Degrees clockwise from north. */
  azimuthDeg: number;
}

/** Where the sun is at `timeMs` seen from `lat`/`lon`: the usual low-precision formulas, well under a degree off. */
export function sunPosition(timeMs: number, lat: number, lon: number): SunPosition {
  const d = timeMs / 86_400_000 - 10_957.5; // days since 2000-01-01 12:00 UTC
  const g = rad(357.529 + 0.98560028 * d);
  const q = 280.459 + 0.98564736 * d;
  const l = rad(q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const e = rad(23.439 - 0.00000036 * d);
  const ra = Math.atan2(Math.cos(e) * Math.sin(l), Math.cos(l));
  const dec = Math.asin(Math.sin(e) * Math.sin(l));
  const gmstDeg = (18.697374558 + 24.06570982441908 * d) * 15;
  const h = rad(gmstDeg + lon) - ra;
  const phi = rad(lat);
  const elevation = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(h));
  const azimuth = Math.atan2(-Math.sin(h), Math.tan(dec) * Math.cos(phi) - Math.sin(phi) * Math.cos(h));
  return { elevationDeg: deg(elevation), azimuthDeg: (deg(azimuth) + 360) % 360 };
}

/**
 * How squarely the sun hits a slope of `slopeDeg` facing `exposure`, 0–1 (the cosine of the angle
 * between the sun and the slope's normal); 0 when the sun is down or behind the slope.
 */
export function sunOnSlope(sun: SunPosition, exposure: Exposure, slopeDeg: number): number {
  if (sun.elevationDeg <= 0) return 0;
  const el = rad(sun.elevationDeg);
  if (exposure === 'flat') return Math.sin(el);
  const tilt = rad(slopeDeg);
  const cos = Math.cos(tilt) * Math.sin(el) + Math.sin(tilt) * Math.cos(el) * Math.cos(rad(sun.azimuthDeg - FACING[exposure]));
  return Math.max(0, cos);
}

/** What the sun adds to the snow surface's temperature, °C: up to `maxC` in full sun straight on, none under full cloud. */
export function sunWarmingC(onSlope: number, cloudPct: number, maxC: number): number {
  const clear = 1 - Math.max(0, Math.min(100, cloudPct)) / 100;
  return maxC * clear * onSlope;
}
