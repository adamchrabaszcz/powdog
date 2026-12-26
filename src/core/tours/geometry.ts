// Line and ring geometry for the tours file (#337): metres between points, Chaikin smoothing, points every few
// metres, Douglas–Peucker simplification in metres that never drops a whole line, distance to a line, rounding.
// Small distances on a local flat projection, which is exact enough over a 12 km area. No I/O.

import { M_PER_DEG_LAT, M_PER_DEG_LON } from './grid.ts';

type XY = readonly [number, number, ...number[]];

/** Metres east and north per degree at a latitude. */
export const metresPerDeg = (lat: number): [number, number] => [M_PER_DEG_LON * Math.cos((lat * Math.PI) / 180), M_PER_DEG_LAT];

export function metresBetween(a: XY, b: XY): number {
  const [kx, ky] = metresPerDeg((a[1] + b[1]) / 2);
  return Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * ky);
}

export function lengthM(line: readonly XY[]): number {
  let m = 0;
  for (let k = 1; k < line.length; k++) m += metresBetween(line[k - 1]!, line[k]!);
  return m;
}

/** One pass of Chaikin's corner cutting on an open line, its ends kept. */
export function chaikinLine(l: [number, number][]): [number, number][] {
  if (l.length < 3) return l;
  const out: [number, number][] = [l[0]!];
  for (let k = 0; k + 1 < l.length; k++) {
    const p = l[k]!;
    const q = l[k + 1]!;
    out.push([0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]], [0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]]);
  }
  out.push(l.at(-1)!);
  return out;
}

/** Points along a line at most `stepM` apart, the line's own points kept. */
export function densify(line: [number, number][], stepM: number): [number, number][] {
  if (!line.length) return [];
  const out: [number, number][] = [line[0]!];
  for (let k = 1; k < line.length; k++) {
    const a = line[k - 1]!;
    const b = line[k]!;
    const n = Math.max(1, Math.ceil(metresBetween(a, b) / stepM));
    for (let q = 1; q <= n; q++) out.push([a[0] + ((b[0] - a[0]) * q) / n, a[1] + ((b[1] - a[1]) * q) / n]);
  }
  return out;
}

/** The distance from p to the segment a–b, m, on a flat projection at p's latitude. */
export function segmentDistanceM(p: XY, a: XY, b: XY): number {
  const [kx, ky] = metresPerDeg(p[1]);
  const ax = (a[0] - p[0]) * kx;
  const ay = (a[1] - p[1]) * ky;
  const bx = (b[0] - p[0]) * kx;
  const by = (b[1] - p[1]) * ky;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const u = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
  return Math.hypot(ax + u * dx, ay + u * dy);
}

/** The distance from a point to a line, m. */
export function lineDistanceM(p: XY, line: readonly XY[]): number {
  if (line.length === 1) return metresBetween(p, line[0]!);
  let best = Infinity;
  for (let k = 1; k < line.length; k++) best = Math.min(best, segmentDistanceM(p, line[k - 1]!, line[k]!));
  return best;
}

/**
 * The indices Douglas–Peucker keeps at a tolerance in metres: always both ends, so a short line keeps its shape
 * and is never dropped. On a closed ring (ends equal) it measures from that point, not from a line of length 0.
 */
export function simplifyIndices(line: readonly XY[], tolM: number): number[] {
  if (line.length < 3) return line.map((_, k) => k);
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const stack: [number, number][] = [[0, line.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let max = 0;
    let at = -1;
    const pa = line[a]!;
    const pb = line[b]!;
    const closed = pa[0] === pb[0] && pa[1] === pb[1];
    for (let k = a + 1; k < b; k++) {
      const d = closed ? metresBetween(line[k]!, pa) : segmentDistanceM(line[k]!, pa, pb);
      if (d > max) {
        max = d;
        at = k;
      }
    }
    if (at >= 0 && max > tolM) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  const out: number[] = [];
  keep.forEach((v, k) => v && out.push(k));
  return out;
}

/** Degrees to 5 decimals (about 1 m), the file's precision. */
export const round5 = (v: number) => Math.round(v * 1e5) / 1e5;
/** Tenths, for angles. */
export const round1 = (v: number) => Math.round(v * 10) / 10;

/** A [lon, lat] rounded to the file's precision. */
export const roundLonLat = ([lon, lat]: XY): [number, number] => [round5(lon), round5(lat)];

/** A line simplified to `tolM` and rounded, 2D. */
export function finishLine2d(line: [number, number][], tolM: number): [number, number][] {
  const kept = simplifyIndices(line, tolM).map((k) => roundLonLat(line[k]!));
  // rounding can make two kept points one; a line keeps at least its two ends
  const out = kept.filter((p, k) => k === 0 || p[0] !== kept[k - 1]![0] || p[1] !== kept[k - 1]![1]);
  return out.length >= 2 ? out : [kept[0]!, kept.at(-1)!];
}
