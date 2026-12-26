// Where a run can end (#337, ADR 0024): who rides decides what counts as a way out. A splitboarder skins out of a
// valley, a lift rider can't: per mode, a trail, road or village close enough and not too far up, and in lift mode
// from there out to a road, village or piste with little climbing or flat walking. No I/O.

import { CellHeap } from './heap.ts';
import { DIRS, type Terrain, inside } from './grid.ts';
import { type Masks, TRAIL } from './masks.ts';
import type { ToursSettings, WayOutSettings } from './settings.ts';

/** One step a → b along a mapped line towards the way out: metres climbed, plus flat walking at its factor. */
export function stepEffort(t: Terrain, a: number, b: number, d: number, s: Pick<ToursSettings['wayOut'], 'rideMinDrop' | 'flatWalkFactor'>): number {
  const rise = t.z[b]! - t.z[a]!;
  const flat = -rise / t.dist[d]! < s.rideMinDrop;
  return Math.max(0, rise) + (flat ? t.dist[d]! * s.flatWalkFactor : 0);
}

/** From every cell on a mapped line, the least effort out along mapped lines to a road, a village or a piste, m. */
export function effortOut(t: Terrain, m: Masks, s: ToursSettings['wayOut']): Float64Array {
  const effort = new Float64Array(t.n).fill(Infinity);
  const heap = new CellHeap();
  for (let i = 0; i < t.n; i++)
    if (m.road[i] || m.town[i] || m.trail[i] === TRAIL.piste) {
      effort[i] = 0;
      heap.push(0, i);
    }
  while (heap.size) {
    const c = heap.peekCost();
    const b = heap.popCell();
    if (c > effort[b]!) continue;
    const bx = b % t.w;
    const by = Math.floor(b / t.w);
    for (let d = 0; d < 8; d++) {
      const ax = bx + DIRS[d]![0];
      const ay = by + DIRS[d]![1];
      if (!inside(t, ax, ay)) continue;
      const a = ay * t.w + ax;
      if (!m.trail[a] && !m.road[a]) continue;
      const nc = c + stepEffort(t, a, b, d, s);
      if (nc < effort[a]!) {
        effort[a] = nc;
        heap.push(nc, a);
      }
    }
  }
  return effort;
}

/** Per cell, whether it has a way out: a trail, road or village within reach, not too far up, with its effort out allowed. */
export function wayOutCells(t: Terrain, m: Masks, effort: Float64Array, w: WayOutSettings): Uint8Array {
  const maxEffort = w.maxEffortOutM ?? Infinity;
  const R = w.radiusCells;
  const out = new Uint8Array(t.n);
  for (let i = 0; i < t.n; i++) {
    const x = i % t.w;
    const y = Math.floor(i / t.w);
    const zi = t.z[i]!;
    search: for (let dy = -R; dy <= R; dy++)
      for (let dx = -R; dx <= R; dx++) {
        if (!inside(t, x + dx, y + dy)) continue;
        const j = (y + dy) * t.w + x + dx;
        if ((m.trail[j] || m.road[j] || m.town[j]) && t.z[j]! - zi <= w.maxClimbM && (m.town[j] || effort[j]! <= maxEffort)) {
          out[i] = 1;
          break search;
        }
      }
  }
  return out;
}
