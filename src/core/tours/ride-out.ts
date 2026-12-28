// The ride-out back to a base (#337, ADR 0024): from every cell on a mapped line near it, the least climbing and
// flat walking along mapped lines (and the few cells between the base and them) to the base; downhill is free. No I/O.

import { CellHeap } from './heap.ts';
import { DIRS, type Terrain, inside } from './grid.ts';
import type { Masks } from './masks.ts';
import type { ToursSettings } from './settings.ts';
import { stepEffort } from './way-out.ts';

export interface RideOut {
  /** Effort from each cell to the base, m; Infinity past `maxM`. */
  cost: Float64Array;
  /** The next cell towards the base, -1 at the base or unreached. */
  next: Int32Array;
}

export function rideOut(
  t: Terrain,
  m: Pick<Masks, 'trail' | 'road'>,
  outs: number[],
  maxM: number,
  reachCells: number,
  s: Pick<ToursSettings['wayOut'], 'rideMinDrop' | 'flatWalkFactor'>,
): RideOut {
  const cost = new Float64Array(t.n).fill(Infinity);
  const next = new Int32Array(t.n).fill(-1);
  const near = (i: number) => outs.some((o) => Math.abs((i % t.w) - (o % t.w)) <= reachCells && Math.abs(Math.floor(i / t.w) - Math.floor(o / t.w)) <= reachCells);
  const heap = new CellHeap();
  for (const o of outs) {
    cost[o] = 0;
    heap.push(0, o);
  }
  while (heap.size) {
    const c = heap.peekCost();
    const b = heap.popCell();
    if (c > cost[b]! || c > maxM) continue;
    const bx = b % t.w;
    const by = Math.floor(b / t.w);
    for (let d = 0; d < 8; d++) {
      const ax = bx + DIRS[d]![0];
      const ay = by + DIRS[d]![1];
      if (!inside(t, ax, ay)) continue;
      const a = ay * t.w + ax;
      if (!m.trail[a] && !m.road[a] && !near(a)) continue;
      // the step a → b, towards the base
      const nc = c + stepEffort(t, a, b, d, s);
      if (nc < cost[a]!) {
        cost[a] = nc;
        next[a] = b;
        heap.push(nc, a);
      }
    }
  }
  return { cost, next };
}

/**
 * A cell's ways out: the mapped cells (trail or road) within `R` cells of it each way, and the climb to each, m. One
 * source for where a run's ride-out starts (`loops.ts`) and whether a cell has a way home (`cut-back.ts`), #373.
 */
export function exitsAt(t: Terrain, m: Pick<Masks, 'trail' | 'road'>, cell: number, R: number): [number, number][] {
  const x = cell % t.w;
  const y = Math.floor(cell / t.w);
  const list: [number, number][] = [];
  for (let dy = -R; dy <= R; dy++)
    for (let dx = -R; dx <= R; dx++) {
      if (!inside(t, x + dx, y + dy)) continue;
      const j = (y + dy) * t.w + x + dx;
      if (m.trail[j] || m.road[j]) list.push([j, Math.max(0, t.z[j]! - t.z[cell]!)]);
    }
  return list;
}

/** The cells from `cell` along the ride-out to the base. */
export function traceOut(out: Pick<RideOut, 'next'>, cell: number): number[] {
  const cells: number[] = [];
  for (let i = cell, guard = 0; i >= 0 && guard < out.next.length; i = out.next[i]!, guard++) cells.push(i);
  return cells;
}
