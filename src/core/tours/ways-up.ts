// Ways up (#337, ADR 0024): the cheapest skin track from a base to every cell. Steep ground needs switchbacks and
// climbing costs; ski-touring routes, trails and forest roads are cheaper, forest and dwarf pine dearer, and slopes
// over 30° (avalanche terrain) are avoided more the steeper they are. No I/O.

import { CellHeap } from './heap.ts';
import { DIRS, type Terrain, inside } from './grid.ts';
import { type Masks, TRAIL } from './masks.ts';
import type { ToursSettings } from './settings.ts';

/** The cost of one skin step from cell i to its neighbour j in direction d; Infinity where nobody goes. */
export function upCost(t: Terrain, m: Pick<Masks, 'cliff' | 'trail' | 'scrub' | 'forest'>, i: number, j: number, d: number, s: ToursSettings['up']): number {
  const slope = t.slope[j]!;
  if (m.cliff[j] || slope > s.maxSlopeDeg) return Infinity;
  const dist = t.dist[d]!;
  const dz = t.z[j]! - t.z[i]!;
  let c = dist * Math.max(1, dz / dist / s.switchbackGrade);
  if (dz > 0) c += dz * s.climbWeight;
  if (slope > s.avoidFromDeg) c *= 1 + (slope - s.avoidFromDeg) / s.avoidPerDeg;
  const tr = m.trail[j]!;
  if (tr === TRAIL.skitour) c *= s.skitour;
  else if (tr === TRAIL.path || tr === TRAIL.hiking) c *= s.trail;
  else if (tr === TRAIL.piste) c *= s.piste;
  else if (m.scrub[j]) c *= s.scrub;
  else if (m.forest[j]) c *= s.forest;
  return c;
}

/** The skin search from a set of cells: each cell's cost, the cell it's reached from, and which source its way began at. */
export interface UpSearch {
  cost: Float64Array;
  from: Int32Array;
  root: Int32Array;
}

export function waysUp(t: Terrain, m: Pick<Masks, 'cliff' | 'trail' | 'scrub' | 'forest'>, sources: number[], s: ToursSettings['up']): UpSearch {
  const cost = new Float64Array(t.n).fill(Infinity);
  const from = new Int32Array(t.n).fill(-1);
  const root = new Int32Array(t.n).fill(-1);
  const heap = new CellHeap();
  for (const u of sources) {
    cost[u] = 0;
    root[u] = u;
    heap.push(0, u);
  }
  while (heap.size) {
    const c = heap.peekCost();
    const i = heap.popCell();
    if (c > cost[i]!) continue;
    const x = i % t.w;
    const y = Math.floor(i / t.w);
    for (let d = 0; d < 8; d++) {
      const nx = x + DIRS[d]![0];
      const ny = y + DIRS[d]![1];
      if (!inside(t, nx, ny)) continue;
      const j = ny * t.w + nx;
      const nc = c + upCost(t, m, i, j, d, s);
      if (nc < cost[j]!) {
        cost[j] = nc;
        from[j] = i;
        root[j] = root[i]!;
        heap.push(nc, j);
      }
    }
  }
  return { cost, from, root };
}

/** The cells from a search's source to `cell`, in order; empty where the cell can't be reached. */
export function traceUp(search: Pick<UpSearch, 'from' | 'cost'>, cell: number): number[] {
  if (!Number.isFinite(search.cost[cell]!)) return [];
  const cells: number[] = [];
  for (let i = cell, guard = 0; i >= 0 && guard < search.from.length; i = search.from[i]!, guard++) cells.push(i);
  return cells.reverse();
}
