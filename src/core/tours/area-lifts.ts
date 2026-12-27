// The lift area of a spot's own ski area (#350): the faces that drain to its lifts' bottom stations. Heights are
// filled first (priority flood, flats given a tiny rise) so every cell drains to the grid's edge, then each cell
// flows to its steepest neighbour (D8). The lifts whose top is near the start seed the area; then any lift with
// its bottom or top in it joins, while it rises at least `liftMinRiseM`. Each joined lift adds the cells draining
// into a disk around its bottom, capped to those near its own line, so a valley lift doesn't take the valley. No I/O.

import { type CellMask, emptyMask, markDisk } from './area-mask.ts';
import { liftRise } from './area-start.ts';
import type { Lift } from './bases.ts';
import { metresBetween, segmentDistanceM } from './geometry.ts';
import { DIRS, type Terrain, cellLonLat, inside } from './grid.ts';
import { CellHeap } from './heap.ts';
import type { ToursSettings } from './settings.ts';
import type { LonLat } from './types.ts';

/** A filled flat cell rises this much above the one it drains to, m: enough to give it a way out, too little to see. */
const FLAT_RISE_M = 1e-3;

type LiftAreaSettings = Pick<ToursSettings['area'], 'seedLiftM' | 'liftMinRiseM' | 'outletM' | 'capM'>;

/** Heights with every pit filled up to its spill point (priority flood from the grid's edge). */
export function filledHeights(t: Terrain): Float64Array {
  const z = Float64Array.from(t.z);
  const done = new Uint8Array(t.n);
  const heap = new CellHeap();
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      if (x > 0 && y > 0 && x < t.w - 1 && y < t.h - 1) continue;
      const i = y * t.w + x;
      done[i] = 1;
      heap.push(z[i]!, i);
    }
  while (heap.size) {
    const c = heap.popCell();
    const cx = c % t.w;
    const cy = (c - cx) / t.w;
    for (const [dx, dy] of DIRS) {
      if (!inside(t, cx + dx, cy + dy)) continue;
      const n = (cy + dy) * t.w + cx + dx;
      if (done[n]) continue;
      done[n] = 1;
      if (z[n]! <= z[c]!) z[n] = z[c]! + FLAT_RISE_M;
      heap.push(z[n]!, n);
    }
  }
  return z;
}

/** Which cells drain into each cell, as lists in one array: cell i's are `from[start[i]]` up to `from[start[i + 1]]`. */
export interface Drainage {
  start: Int32Array;
  from: Int32Array;
}

/** Each cell's steepest way down on the filled heights (D8), turned round: the cells draining into each. */
export function drainage(t: Terrain): Drainage {
  const z = filledHeights(t);
  const to = new Int32Array(t.n).fill(-1);
  for (let y = 0; y < t.h; y++)
    for (let x = 0; x < t.w; x++) {
      const i = y * t.w + x;
      let drop = 0;
      DIRS.forEach(([dx, dy], k) => {
        if (!inside(t, x + dx, y + dy)) return;
        const n = (y + dy) * t.w + x + dx;
        const s = (z[i]! - z[n]!) / t.dist[k]!;
        if (s > drop) [drop, to[i]] = [s, n];
      });
    }
  const start = new Int32Array(t.n + 1);
  for (let i = 0; i < t.n; i++) if (to[i]! >= 0) start[to[i]! + 1]!++;
  for (let i = 0; i < t.n; i++) start[i + 1]! += start[i]!;
  const from = new Int32Array(start[t.n]!);
  const fill = start.slice(0, t.n);
  for (let i = 0; i < t.n; i++) if (to[i]! >= 0) from[fill[to[i]!]!++] = i;
  return { start, from };
}

const ends = (l: Lift): [LonLat, LonLat] => [
  [l.bottomAt.lon, l.bottomAt.lat],
  [l.topAt.lon, l.topAt.lat],
];

/** Adds to the mask the disk of `outletM` around a lift's bottom and every cell draining into it within `capM` of its line. */
export function drainToLift(t: Terrain, d: Drainage, mask: CellMask, lift: Lift, s: Pick<LiftAreaSettings, 'outletM' | 'capM'>): void {
  const [bottom, top] = ends(lift);
  const outlet = emptyMask(t);
  markDisk(t, outlet, bottom, s.outletM);
  const queue: number[] = [];
  outlet.forEach((v, i) => {
    if (!v) return;
    queue.push(i);
    mask[i] = 1;
  });
  const nearLine = (i: number) => segmentDistanceM(cellLonLat(t, i), bottom, top) <= s.capM;
  while (queue.length) {
    const i = queue.pop()!;
    for (let k = d.start[i]!; k < d.start[i + 1]!; k++) {
      const j = d.from[k]!;
      if (mask[j] || !nearLine(j)) continue;
      mask[j] = 1;
      queue.push(j);
    }
  }
}

export interface LiftArea {
  mask: CellMask;
  /** The joined lifts, by their index in the lifts given. */
  joined: number[];
}

/** The lift area from the start: seed lifts near it, then every lift reaching into the area, until none joins. */
export function liftArea(t: Terrain, lifts: Lift[], start: LonLat, s: LiftAreaSettings): LiftArea {
  const mask = emptyMask(t);
  const joined: number[] = [];
  if (!lifts.length) return { mask, joined };
  const d = drainage(t);
  const join = (k: number) => {
    joined.push(k);
    drainToLift(t, d, mask, lifts[k]!, s);
  };
  const big = (l: Lift) => liftRise(t, l) >= s.liftMinRiseM;
  lifts.forEach((l, k) => {
    if (big(l) && metresBetween(ends(l)[1], start) <= s.seedLiftM) join(k);
  });
  for (let more = true; more; ) {
    more = false;
    lifts.forEach((l, k) => {
      if (joined.includes(k) || !big(l) || !(mask[l.bottom] || mask[l.top])) return;
      join(k);
      more = true;
    });
  }
  return { mask, joined };
}
