// Cell masks on the terrain grid for the spot's own ski area (#350): a disk around a point, a strip along a line,
// a mask grown by some metres, and whether a point, line or ring touches a mask. Distances in metres on the grid's
// cell size. No I/O.

import { inPolygon } from '../avalanche-region.ts';
import { densify } from './geometry.ts';
import { type Terrain, cellAt, cellLonLat, inside, latOf, lonOf } from './grid.ts';
import type { LonLat } from './types.ts';

/** One byte per terrain cell, 1 where the cell is in. */
export type CellMask = Uint8Array;

export const emptyMask = (t: Terrain): CellMask => new Uint8Array(t.n);

/** The cell a [lon, lat] falls in, or -1 outside the grid. */
export const cellOfLonLat = (t: Terrain, [lon, lat]: LonLat): number => cellAt(t, { lon, lat });

export function inMask(t: Terrain, mask: CellMask, p: LonLat): boolean {
  const i = cellOfLonLat(t, p);
  return i >= 0 && mask[i] === 1;
}

/** Each cell whose centre is within `m` of the point (beyond the grid: none), by its index. */
function eachCellWithin(t: Terrain, [lon, lat]: LonLat, m: number, visit: (i: number) => void): void {
  const fx = (lon - t.lon0) / t.dlon;
  const fy = (t.lat0 - lat) / t.dlat;
  const rx = Math.ceil(m / t.dx);
  const ry = Math.ceil(m / t.dy);
  const x0 = Math.round(fx);
  const y0 = Math.round(fy);
  for (let y = y0 - ry; y <= y0 + ry; y++)
    for (let x = x0 - rx; x <= x0 + rx; x++) {
      if (!inside(t, x, y) || Math.hypot((x - fx) * t.dx, (y - fy) * t.dy) > m) continue;
      visit(y * t.w + x);
    }
}

/** Sets the cells within `m` of a point. */
export function markDisk(t: Terrain, mask: CellMask, p: LonLat, m: number): void {
  eachCellWithin(t, p, m, (i) => (mask[i] = 1));
}

/** Points along a line no more than half a cell apart, so nothing between two far-apart points is skipped. */
const alongLine = (t: Terrain, line: readonly LonLat[]): LonLat[] => (line.length < 2 ? [...line] : densify([...line], Math.min(t.dx, t.dy) / 2));

/** Sets the cells within `m` of a line (a strip each side of it; `m` = 0: the cells it crosses). */
export function markStrip(t: Terrain, mask: CellMask, line: readonly LonLat[], m: number): void {
  for (const p of alongLine(t, line)) {
    if (m > 0) markDisk(t, mask, p, m);
    const i = cellOfLonLat(t, p);
    if (i >= 0) mask[i] = 1;
  }
}

/** Whether any cell of the mask lies within `m` of the point. */
export function nearMask(t: Terrain, mask: CellMask, p: LonLat, m: number): boolean {
  if (inMask(t, mask, p)) return true;
  let near = false;
  eachCellWithin(t, p, m, (i) => (near ||= mask[i] === 1));
  return near;
}

/** Whether a line (or a ring's edge) crosses a cell of the mask anywhere along it. */
export const lineTouches = (t: Terrain, mask: CellMask, line: readonly LonLat[]): boolean => alongLine(t, line).some((p) => inMask(t, mask, p));

/**
 * Each set cell's piece of the mask (pieces touching by a side or a corner are one), numbered from 0 in the order
 * their first cell comes row by row; -1 where unset.
 */
export function pieceLabels(t: Terrain, mask: CellMask): Int32Array {
  const label = new Int32Array(t.n).fill(-1);
  let next = 0;
  for (let i = 0; i < t.n; i++) {
    if (!mask[i] || label[i]! >= 0) continue;
    label[i] = next;
    const queue = [i];
    while (queue.length) {
      const c = queue.pop()!;
      const cx = c % t.w;
      const cy = (c - cx) / t.w;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const n = (cy + dy) * t.w + cx + dx;
          if (!inside(t, cx + dx, cy + dy) || !mask[n] || label[n]! >= 0) continue;
          label[n] = next;
          queue.push(n);
        }
    }
    next++;
  }
  return label;
}

/** One cell of each separate piece of the mask (`pieceLabels`), its first row by row, worked out once per mask. */
const piecesOf = new WeakMap<CellMask, number[]>();
export function pieceCells(t: Terrain, mask: CellMask): number[] {
  const known = piecesOf.get(mask);
  if (known) return known;
  const label = pieceLabels(t, mask);
  const firsts: number[] = [];
  // pieces are numbered in the order their first cell comes, so piece k's first cell is the k-th new label
  for (let i = 0; i < t.n; i++) if (label[i] === firsts.length) firsts.push(i);
  piecesOf.set(mask, firsts);
  return firsts;
}

/** Whether a ring has a piece of the mask inside it (a big patch around a small area, or around one of its strips). */
export function ringCovers(t: Terrain, mask: CellMask, ring: LonLat[]): boolean {
  return pieceCells(t, mask).some((i) => {
    const [lon, lat] = cellLonLat(t, i);
    return inPolygon(lon, lat, [ring]);
  });
}

/** Whether a line enters a polygon (outer ring, then holes) anywhere along it. */
export function lineEnters(t: Terrain, line: readonly LonLat[], polygon: LonLat[][]): boolean {
  const outer = polygon[0];
  if (!outer?.length) return false;
  // a box test first: most lines are nowhere near the polygon
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of outer) [w, s, e, n] = [Math.min(w, lon), Math.min(s, lat), Math.max(e, lon), Math.max(n, lat)];
  // on the line filled in every half cell, so a long straight segment (a two-point lift) crossing the box isn't missed
  const points = alongLine(t, line);
  if (!points.some(([lon, lat]) => lon >= w - t.dlon && lon <= e + t.dlon && lat >= s - t.dlat && lat <= n + t.dlat)) return false;
  return points.some(([lon, lat]) => inPolygon(lon, lat, polygon));
}

/** Whether a ring touches the mask: its edge crosses it, or it has the mask inside. */
export const ringTouches = (t: Terrain, mask: CellMask, ring: LonLat[]): boolean => lineTouches(t, mask, ring) || ringCovers(t, mask, ring);

/** The mask grown by `m` each way: only its edge cells spread, the inside is in already. */
export function grownMask(t: Terrain, mask: CellMask, m: number): CellMask {
  const out = Uint8Array.from(mask);
  if (m <= 0) return out;
  const set = (x: number, y: number) => inside(t, x, y) && mask[y * t.w + x] === 1;
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      if (!set(x, y) || (set(x - 1, y) && set(x + 1, y) && set(x, y - 1) && set(x, y + 1))) continue;
      markDisk(t, out, [lonOf(t, x), latOf(t, y)], m);
    }
  return out;
}
