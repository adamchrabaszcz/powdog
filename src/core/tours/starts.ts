// Where runs start (#337, ADR 0024): peaks, huts and shelters (where people stop and drop in), lift tops for the lift
// mode only (the model passes split none, #424), every few high cells, ridge lines at any height, and either side of
// marked trails high up. Each start's jitter, and each run's walk, draws its own seeded stream (`streamOf`), so adding
// or removing one start leaves every other start where it was (#424). No I/O.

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

/** What a stream is drawn for, so a start's jitter and its run never draw the same numbers. */
export const STREAM = { jitter: 1, run: 2 } as const;

/** One mixing step of a 32-bit hash: `h` with `v` folded in. */
function mix(h: number, v: number): number {
  h = Math.imul(h ^ v, 0x85ebca6b);
  return h ^ (h >>> 13);
}

/**
 * The seeded stream of one start or run (#424): from the seed, what it's for, its cell and its number `k` among those
 * at that cell, so it draws the same numbers whatever other starts there are.
 */
export function streamOf(seed: number, use: number, cell: number, k: number): () => number {
  return seededRandom(mix(mix(mix(seed | 0, use), cell), k));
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

/** A start up to `jitterCells` from a cell, each way, from that cell's own stream. */
function jitterer(t: Terrain, J: number, seed: number): (i: number) => number {
  // how many jittered starts each cell has given so far: the next one's number in its stream
  const fromCell = new Map<number, number>();
  return (i) => {
    const k = fromCell.get(i) ?? 0;
    fromCell.set(i, k + 1);
    const rand = streamOf(seed, STREAM.jitter, i, k);
    const x = Math.min(t.w - 1, Math.max(0, (i % t.w) + Math.round((rand() - 0.5) * 2 * J)));
    const y = Math.min(t.h - 1, Math.max(0, Math.floor(i / t.w) + Math.round((rand() - 0.5) * 2 * J)));
    return y * t.w + x;
  };
}

/** Adds `per` jittered starts round each of `list`'s points on the grid to `seeds`. */
function addAround(seeds: number[], t: Terrain, list: LatLon[], per: number, jittered: (i: number) => number): void {
  for (const p of list) {
    const c = cellAt(t, p);
    if (c >= 0) for (let k = 0; k < per; k++) seeds.push(jittered(c));
  }
}

/** Only `per` jittered starts round each of `list`'s points, as `startCells` sets them off (the lift tops' runs for the ways down, #424). */
export function pointStarts(t: Terrain, list: LatLon[], per: number, s: Pick<ToursSettings['starts'], 'jitterCells'>, seed: number): Int32Array {
  const seeds: number[] = [];
  addAround(seeds, t, list, per, jitterer(t, s.jitterCells, seed));
  return Int32Array.from(seeds);
}

/** Every run's start cell, in the order they're run each round; `seed` is the runs' seed (`ToursSettings.seed`). */
export function startCells(t: Terrain, m: Masks, points: StartPoints, s: ToursSettings['starts'], seed: number): Int32Array {
  const seeds: number[] = [];
  const jittered = jitterer(t, s.jitterCells, seed);
  const around = (list: LatLon[], per: number) => addAround(seeds, t, list, per, jittered);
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
