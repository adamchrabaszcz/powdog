// Runs cut back to a way home (#373, ADR 0024): a rider stops the descent where they can still get back to the car.
// A run whose end has no ride-out to any base within the mode's limit ends instead at the lowest cell it passed that
// has one, if it still drops enough by then. One ride-out search from every base at once; only the cut runs are
// returned, for loops of their own. No I/O.

import type { Base } from './bases.ts';
import { type Terrain, inside } from './grid.ts';
import type { Masks } from './masks.ts';
import { rideOut } from './ride-out.ts';
import type { KeptRun } from './runs.ts';
import type { ToursSettings } from './settings.ts';
import type { Mode } from './types.ts';

export function cutToWayHome(
  t: Terrain,
  m: Pick<Masks, 'trail' | 'road'>,
  kept: KeptRun[],
  bases: Base[],
  mode: Mode,
  s: Pick<ToursSettings, 'loops' | 'wayOut' | 'runs'>,
): KeptRun[] {
  const L = s.loops;
  const rideOutMax = mode === 'split' ? L.maxRideOutM : L.liftMaxRideOutM;
  const out = rideOut(t, m, bases.flatMap((b) => b.outs), rideOutMax, L.parkReachCells, s.wayOut);
  const R = s.wayOut[mode].radiusCells;
  // a cell's way home: the climb to a mapped line within reach, then that line's ride-out to the nearest base
  const wayHome = (c: number) => {
    const x = c % t.w;
    const y = Math.floor(c / t.w);
    let best = Infinity;
    for (let dy = -R; dy <= R; dy++)
      for (let dx = -R; dx <= R; dx++) {
        if (!inside(t, x + dx, y + dy)) continue;
        const j = (y + dy) * t.w + x + dx;
        if ((m.trail[j] || m.road[j]) && Number.isFinite(out.cost[j]!)) best = Math.min(best, Math.max(0, t.z[j]! - t.z[c]!) + out.cost[j]!);
      }
    return best;
  };
  const cut: KeptRun[] = [];
  for (const r of kept) {
    if (wayHome(r.end) <= rideOutMax) continue;
    for (let q = r.path.length - 2; q > 0; q--) {
      if (wayHome(r.path[q]!) > rideOutMax) continue;
      const dropM = t.z[r.path[0]!]! - t.z[r.path[q]!]!;
      if (q >= s.runs.keepMinCells && dropM >= s.runs.keepMinDropM) cut.push({ start: r.start, end: r.path[q]!, dropM, path: r.path.slice(0, q + 1) });
      break;
    }
  }
  return cut;
}
