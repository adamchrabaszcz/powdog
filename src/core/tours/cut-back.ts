// Runs cut back to a way home (#373, ADR 0024): a rider stops the descent where they can still get back to the car.
// A run whose end has no ride-out to any base within the mode's limit ends instead at the lowest cell it passed that
// has one, if it still drops enough by then. One ride-out search from every base at once; only the cut runs are
// returned, for loops of their own. No I/O.

import type { Base } from './bases.ts';
import type { Terrain } from './grid.ts';
import type { Masks } from './masks.ts';
import { exitsAt, rideOut } from './ride-out.ts';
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
  // a cell's way home: the climb to a way out (`exitsAt`, as a loop's ride-out starts), then its ride-out to the
  // nearest base; kept per cell, as runs share their lower paths
  const known = new Float64Array(t.n).fill(Number.NaN);
  const wayHome = (c: number) => {
    if (Number.isNaN(known[c]!)) known[c] = exitsAt(t, m, c, R).reduce((a, [j, climb]) => Math.min(a, climb + out.cost[j]!), Infinity);
    return known[c]!;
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
