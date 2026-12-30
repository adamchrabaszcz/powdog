// Loops (#337, ADR 0024): a tour goes from a base back to it. For each base, the cheapest way up to every cell and
// the cheapest ride-out back from every mapped line near a run's end; a kept run is a loop for the base that gives
// it the cheapest way up plus ride-out, when the ride-out is short enough. Split: skins from the car, and a loop
// starts at least `minTopShare` of the way up to the base's highest start (no laps from halfway up). Lift: lifts up,
// a hike from a top station (never down to the start), a ride-out to one of the system's bottom stations. A base's
// runs are grouped by their way down (`groupsByWay`, #382), so a car park or lift system can have several loops; one
// whose descent is a near-copy of a busier one's of the same base and mode is dropped. Then (#373) the runs whose end
// has no way home, cut back to one (`cutToWayHome`), make extra loops of their own, grouped the same way; the first
// loops stay as they are, and an extra loop that is a near-copy of one of them, cut shorter, is dropped. No I/O.

import type { Base } from './bases.ts';
import { cutToWayHome } from './cut-back.ts';
import { metresBetween } from './geometry.ts';
import { DIRS, type Terrain, cellAt, cellLonLat, heightAt, inside } from './grid.ts';
import type { Masks } from './masks.ts';
import { finishDescent, linesTop, typicalRun } from './merge-loop.ts';
import { type RideOut, exitsAt, rideOut, traceOut } from './ride-out.ts';
import { groupsByWay } from './run-groups.ts';
import type { KeptRun } from './runs.ts';
import type { ToursSettings } from './settings.ts';
import type { LatLon, Mode } from './types.ts';
import { type UpSearch, traceUp, waysUp } from './ways-up.ts';

/** One of a loop's lines: cells most of its runs pass, chained busiest next cell to busiest next cell. */
export interface LoopLine {
  cells: number[];
  runs: number;
}

export interface Loop {
  mode: Mode;
  base: Base;
  /** How many runs make this loop. */
  runs: number;
  lines: LoopLine[];
  /** Its descent as one line, along its most typical run (`linesTop`, `typicalRun`, `finishDescent`, #393), from the top down to where the ride-out starts. */
  main: [number, number][];
  /** The one way up: the cheapest skin track (split) or hike from a top station (lift) to where `main` starts. */
  up: number[];
  /** The ride-out, from the busiest end's way out to the base. */
  out: number[];
  /** Where its descent starts (`main`'s first point, #398; the busiest start where no way up reaches it), and where its way up begins (a car park, or a lift's top station). */
  top: number;
  topRoot: number;
  /**
   * One of the base's places, by index (`loopPlace`). Split: the car park most of its runs' ways up leave from. Lift:
   * the bottom station its ride-out ends at (#447), else the system's lowest; the loop's base place: its base point
   * and name, and where its bottom is named.
   */
  busiestPlace: number;
  /** Median climb (split) or hike from the top station (lift), median ride-out effort, best descent, m. */
  climbM: number;
  rideOutM: number;
  bestDropM: number;
}

/** Where a loop's base is drawn (#447): a lift loop's bottom station it ends at (`busiestPlace`), a split loop's base. */
export function basePointOf(loop: Pick<Loop, 'mode' | 'base' | 'busiestPlace'>): LatLon {
  const p = loop.mode === 'lift' ? (loop.base.places[loop.busiestPlace] ?? loop.base) : loop.base;
  return { lat: p.lat, lon: p.lon };
}

/**
 * A loop's place among its base's, by index (#447). Split: the car park its busiest way up leaves from (`upRoot`).
 * Lift: the bottom station its ride-out ends at (`outCells`' last, a cell of `outs`, in the order of `places`); with
 * no ride-out, the system's lowest bottom, the base's own point, so the pin and its name stay together.
 */
export function loopPlace(base: Base, mode: Mode, upRoot: number, outCells: number[]): number {
  const index = (cell: number) => base.places.findIndex((pl) => pl.cell === cell);
  if (mode === 'split') return Math.max(0, index(upRoot));
  const endsAt = outCells.length ? index(outCells.at(-1)!) : -1;
  return endsAt >= 0 ? endsAt : Math.max(0, base.places.findIndex((pl) => pl.lat === base.lat && pl.lon === base.lon));
}

const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;

/** Each run's ways out: the mapped cells within reach of its end, and the climb to each. */
function exitsOf(t: Terrain, m: Pick<Masks, 'trail' | 'road'>, kept: KeptRun[], R: number): [number, number][][] {
  return kept.map((r) => exitsAt(t, m, r.end, R));
}

/** The loop's lines: each cell enough of its runs pass to the busiest next cell, chained. */
function loopLines(t: Terrain, runs: KeptRun[], minRuns: number): LoopLine[] {
  const count = new Map<number, number>();
  const next = new Map<number, number>();
  for (const r of runs)
    for (let q = 0; q < r.path.length; q++) {
      const c = r.path[q]!;
      count.set(c, (count.get(c) ?? 0) + 1);
      if (q + 1 < r.path.length) {
        const key = c * t.n + r.path[q + 1]!;
        next.set(key, (next.get(key) ?? 0) + 1);
      }
    }
  const succ = new Map<number, number>();
  const hasUp = new Set<number>();
  for (const [c, n] of count) {
    if (n < minRuns) continue;
    let best = -1;
    let bestN = 0;
    for (const [dx, dy] of DIRS) {
      const x = (c % t.w) + dx;
      const y = Math.floor(c / t.w) + dy;
      if (!inside(t, x, y)) continue;
      const j = y * t.w + x;
      const v = next.get(c * t.n + j) ?? 0;
      if (v > bestN && (count.get(j) ?? 0) >= minRuns) {
        bestN = v;
        best = j;
      }
    }
    if (best >= 0) {
      succ.set(c, best);
      hasUp.add(best);
    }
  }
  const lines: LoopLine[] = [];
  const seen = new Set<number>();
  for (const [c, n] of count) {
    if (n < minRuns || hasUp.has(c) || seen.has(c)) continue;
    const cells = [c];
    seen.add(c);
    for (let i = c; succ.has(i); ) {
      const j = succ.get(i)!;
      cells.push(j);
      if (seen.has(j)) break;
      seen.add(j);
      i = j;
    }
    if (cells.length >= 2) lines.push({ cells, runs: median(cells.map((x) => count.get(x)!)) });
  }
  return lines;
}

const busiest = (counts: Map<number, number>) => [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0];

type LoopSettings = Pick<ToursSettings, 'loops' | 'wayOut' | 'up' | 'mainLine'>;

/** A base's runs (indices into the pass's runs) as the groups each made into a loop. */
type Grouping = (ks: number[]) => number[][];

/** The loops from one list of runs: each run to its base, each base's runs in `groups`, each group a loop. */
function loopsOf(t: Terrain, m: Masks, kept: KeptRun[], bases: Base[], mode: Mode, s: LoopSettings, groups: Grouping): Loop[] {
  const L = s.loops;
  const rideOutMax = mode === 'split' ? L.maxRideOutM : L.liftMaxRideOutM;
  const exits = exitsOf(t, m, kept, s.wayOut[mode].radiusCells);
  const bestBase = new Int32Array(kept.length).fill(-1);
  const bestCost = new Float64Array(kept.length).fill(Infinity);
  const bestOut = new Float64Array(kept.length);
  const searches = new Map<number, { out: RideOut; up: UpSearch }>();
  for (let p = 0; p < bases.length; p++) {
    const base = bases[p]!;
    const out = rideOut(t, m, base.outs, rideOutMax, L.parkReachCells, s.wayOut);
    const rideOutOf = kept.map((_, k) => exits[k]!.reduce((a, [j, climb]) => Math.min(a, climb + out.cost[j]!), Infinity));
    if (!rideOutOf.some((v) => v <= rideOutMax)) continue;
    const up = waysUp(t, m, base.ups, s.up);
    // lift: the start is above the top station it's reached from (nobody walks down to start), and not too far up
    const reachable = (c: number) => {
      if (!Number.isFinite(up.cost[c]!)) return false;
      if (mode === 'split') return true;
      const rise = t.z[c]! - t.z[up.root[c]!]!;
      return rise >= -L.liftStartBelowTopM && rise <= L.liftMaxHikeM;
    };
    let any = false;
    for (let k = 0; k < kept.length; k++) {
      if (rideOutOf[k]! > rideOutMax || !reachable(kept[k]!.start)) continue;
      const cost = up.cost[kept[k]!.start]! + 2 * rideOutOf[k]!;
      if (cost < bestCost[k]!) {
        bestCost[k] = cost;
        bestBase[k] = p;
        bestOut[k] = rideOutOf[k]!;
        any = true;
      }
    }
    if (any) searches.set(p, { out, up });
  }

  const byBase = new Map<number, number[]>();
  for (let k = 0; k < kept.length; k++) {
    const p = bestBase[k]!;
    if (p < 0) continue;
    const list = byBase.get(p) ?? [];
    list.push(k);
    byBase.set(p, list);
  }
  const loops: Loop[] = [];
  for (const [p, all] of byBase) {
    const base = bases[p]!;
    const { out, up } = searches.get(p)!;
    const climb = (k: number) => t.z[kept[k]!.start]! - t.z[up.root[kept[k]!.start]!]!;
    // a loop is one long descent: nobody skins halfway up for a short lap, so count from the car
    const highest = all.reduce((a, k) => Math.max(a, climb(k)), -Infinity);
    const high = mode === 'split' ? all.filter((k) => climb(k) >= L.minTopShare * highest) : all;
    for (const ks of groups(high)) {
      if (ks.length < L.lineMinRuns * 3) continue;
      const runs = ks.map((k) => kept[k]!);
      const starts = new Map<number, number>();
      const roots = new Map<number, number>();
      for (const r of runs) {
        starts.set(r.start, (starts.get(r.start) ?? 0) + 1);
        roots.set(up.root[r.start]!, (roots.get(up.root[r.start]!) ?? 0) + 1);
      }
      const lines = loopLines(t, runs, L.lineMinRuns);
      // the descent is the most typical run from the top of the loop's busy lines, and decides where it ends (#393)
      const linesAt = linesTop(t, lines, s.mainLine.bandM);
      const typical = linesAt ? typicalRun(t, runs, linesAt, s.mainLine.nearM) : null;
      if (!typical) continue;
      const end = typical.end;
      // the ride-out starts at that end's nearest way out
      let exitCell = -1;
      let exitCost = Infinity;
      const ex = kept.findIndex((r) => r.end === end);
      for (const [j, c] of exits[ex]!) {
        if (c + out.cost[j]! < exitCost) {
          exitCost = c + out.cost[j]!;
          exitCell = j;
        }
      }
      const outCells = exitCell >= 0 ? traceOut(out, exitCell) : [];
      const busiestPlace = loopPlace(base, mode, busiest(roots), outCells);
      const at = basePointOf({ mode, base, busiestPlace });
      const main = finishDescent(Array.from(typical.path, (c) => cellLonLat(t, c)), outCells.length ? cellLonLat(t, outCells[0]!) : [at.lon, at.lat], s.mainLine);
      // runs that only share their way down near the ride-out leave no descent to draw: not a loop (#349)
      if (heightAt(t, main[0]![0], main[0]![1]) - heightAt(t, main.at(-1)![0], main.at(-1)![1]) < L.minDescentDropM) continue;
      // one way up, as the approved design: the cheapest track from the base to where the descent starts (else to
      // the busiest start), not one to every top
      // the loop's top is where its descent starts (#398), so its height, climb and name describe the line drawn
      const descentTop = cellAt(t, { lon: main[0]![0], lat: main[0]![1] });
      const wayUp = traceUp(up, descentTop);
      const top = wayUp.length ? descentTop : busiest(starts);
      loops.push({
        mode,
        base,
        runs: runs.length,
        lines,
        main,
        up: wayUp.length ? wayUp : traceUp(up, top),
        out: outCells,
        top,
        topRoot: up.root[top]!,
        busiestPlace,
        climbM: Math.round(median(ks.map(climb))),
        rideOutM: Math.round(median(ks.map((k) => bestOut[k]!))),
        bestDropM: Math.round(runs.reduce((a, r) => Math.max(a, r.dropM), 0)),
      });
    }
  }
  return loops.sort((a, b) => b.runs - a.runs);
}

/** A near-copy of `others`: at least `copyMaxSharedShare` of its descent's points near one of theirs. */
function nearCopy(loop: Loop, others: Loop[], L: ToursSettings['loops']): boolean {
  const near = loop.main.filter((p) => others.some((f) => f.main.some((q) => metresBetween(p, q) <= L.copySharedM))).length;
  return near >= L.copyMaxSharedShare * loop.main.length;
}

/** The loops (busiest first) without a near-copy of a busier one of the same base and mode (#382); other bases' are other trips. */
function withoutCopies(loops: Loop[], L: ToursSettings['loops']): Loop[] {
  const kept: Loop[] = [];
  for (const l of loops) if (!nearCopy(l, kept.filter((k) => k.base === l.base && k.mode === l.mode), L)) kept.push(l);
  return kept;
}

export function findLoops(t: Terrain, m: Masks, kept: KeptRun[], bases: Base[], mode: Mode, s: LoopSettings & Pick<ToursSettings, 'runs'>): Loop[] {
  const L = s.loops;
  // a lift base is a whole ski area (#447): a share of its runs would drop most of its ways down
  const minShare = mode === 'lift' ? L.liftGroupMinShare : L.groupMinShare;
  // each way down from a base is its own loop (#382)
  const first = withoutCopies(loopsOf(t, m, kept, bases, mode, s, (ks) => groupsByWay(t, kept, ks, s, minShare)), L);
  // a run with no way home ends where it still had one (#373): those runs alone make extra loops, never changing the first
  const cut = cutToWayHome(t, m, kept, bases, mode, s);
  if (!cut.length) return first;
  const extra = loopsOf(t, m, cut, bases, mode, s, (ks) => groupsByWay(t, cut, ks, s, minShare)).filter((l) => l.runs >= L.groupMinRuns && !nearCopy(l, first, L));
  return [...first, ...extra].sort((a, b) => b.runs - a.runs);
}
