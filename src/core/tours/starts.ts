// Where runs start (#337, ADR 0024): peaks, lift tops, huts and shelters (where people stop and drop in), every few
// high cells, ridge lines at any height, and either side of marked trails high up. No I/O.

import { type Terrain, cellAt } from './grid.ts';
import type { Masks } from './masks.ts';
import type { ToursSettings } from './settings.ts';
import type { LatLon } from './types.ts';

/** A seeded random number generator, 0 ≤ r < 1: the same seed draws the same lines. */
export function seededRandom(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let r = Math.imul(state ^ (state >>> 15), 1 | state);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export interface StartPoints {
  peaks: LatLon[];
  liftTops: LatLon[];
  huts: LatLon[];
  shelters: LatLon[];
}

/** Ridge cells: higher than the cells `radius` away on both sides of them, across one of four axes. */
export function ridgeCells(t: Terrain, s: ToursSettings['starts']): number[] {
  const R = s.ridgeRadiusCells;
  const axes = [
    [R, 0],
    [0, R],
    [R, R],
    [R, -R],
  ] as const;
  const out: number[] = [];
  for (let y = R; y < t.h - R; y += s.ridgeStride)
    for (let x = R; x < t.w - R; x += s.ridgeStride) {
      const i = y * t.w + x;
      const h = t.z[i]!;
      if (h < s.ridgeMinElevM) continue;
      if (axes.some(([dx, dy]) => h - t.z[(y + dy) * t.w + x + dx]! >= s.ridgeMinRiseM && h - t.z[(y - dy) * t.w + x - dx]! >= s.ridgeMinRiseM)) out.push(i);
    }
  return out;
}

/** Every run's start cell, in the order they're run each round. */
export function startCells(t: Terrain, m: Masks, points: StartPoints, s: ToursSettings['starts'], rand: () => number): Int32Array {
  const seeds: number[] = [];
  const J = s.jitterCells;
  const jittered = (i: number) => {
    const x = Math.min(t.w - 1, Math.max(0, (i % t.w) + Math.round((rand() - 0.5) * 2 * J)));
    const y = Math.min(t.h - 1, Math.max(0, Math.floor(i / t.w) + Math.round((rand() - 0.5) * 2 * J)));
    return y * t.w + x;
  };
  const around = (list: LatLon[], per: number) => {
    for (const p of list) {
      const c = cellAt(t, p);
      if (c >= 0) for (let k = 0; k < per; k++) seeds.push(jittered(c));
    }
  };
  around(points.peaks, s.perPeak);
  around(points.liftTops, s.perLiftTop);
  for (let y = 0; y < t.h; y += s.gridStride)
    for (let x = 0; x < t.w; x += s.gridStride) if (t.z[y * t.w + x]! >= s.gridMinElevM) for (let k = 0; k < s.perGridCell; k++) seeds.push(y * t.w + x);
  for (const i of ridgeCells(t, s)) for (let k = 0; k < s.perRidgeCell; k++) seeds.push(i);
  around(points.huts, s.perHut);
  around(points.shelters, s.perShelter);
  // anywhere along a marked trail high up, either side of it: people drop in left or right of the ridge trail
  const sorted = Float32Array.from(t.z).sort();
  const trailMin = sorted[Math.floor(sorted.length * (1 - s.trailTopShare))] ?? Infinity;
  for (let y = 0; y < t.h; y += s.trailStride)
    for (let x = 0; x < t.w; x += s.trailStride) {
      const i = y * t.w + x;
      if (m.hike[i] && t.z[i]! >= trailMin) for (let k = 0; k < s.perTrailCell; k++) seeds.push(jittered(i));
    }
  return Int32Array.from(seeds);
}
