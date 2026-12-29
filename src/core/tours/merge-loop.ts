// A loop's descent as one line (#337, the approved design's "descent"), drawn along one real run so it never jumps
// straight across the slope (#393): it starts at the top of the loop's busy lines (`linesTop`); of the runs starting
// near there, the end they reach weighed by how far they drop to it, and the most typical of the runs ending there,
// the one keeping most to the busy corridor (`typicalRun`); then smoothed, its last point kept exactly where the
// ride-out starts so the ride-out carries on from it (`finishDescent`, #348). No I/O.

import { metresBetween } from './geometry.ts';
import { type Terrain, cellLonLat } from './grid.ts';
import type { LoopLine } from './loops.ts';
import type { KeptRun } from './runs.ts';
import type { ToursSettings } from './settings.ts';

/**
 * The top of the loop's busy lines: the centre of their cells in the highest band of `bandM` they reach, weighted
 * by their runs, and a band below their highest cell, the height a run counts as starting at the top from.
 */
export function linesTop(t: Terrain, lines: LoopLine[], bandM: number): { at: [number, number]; z: number } | null {
  let high = -Infinity;
  for (const l of lines) for (const c of l.cells) high = Math.max(high, t.z[c]!);
  const band = Math.round(high / bandM);
  let w = 0;
  let lon = 0;
  let lat = 0;
  for (const l of lines)
    for (const c of l.cells)
      if (Math.round(t.z[c]! / bandM) === band) {
        const p = cellLonLat(t, c);
        w += l.runs;
        lon += p[0] * l.runs;
        lat += p[1] * l.runs;
      }
  return w ? { at: [lon / w, lat / w], z: high - bandM } : null;
}

/**
 * The loop's descent as one of its runs (#393): of `runs` starting within `nearM` of `top` (else those starting at
 * least `top.z` high, else all), the end they reach weighed by how far they drop to it from `top.z` (a long way down
 * many take beats a near stop), and of those ending there the one whose cells the most of all `runs` pass, summed
 * along its path. Null for no runs.
 */
export function typicalRun(t: Terrain, runs: Pick<KeptRun, 'path' | 'start' | 'end'>[], top: { at: [number, number]; z: number }, nearM: number): { end: number; path: Int32Array } | null {
  const heat = new Map<number, number>();
  for (const r of runs) for (const c of r.path) heat.set(c, (heat.get(c) ?? 0) + 1);
  const near = runs.filter((r) => metresBetween(cellLonLat(t, r.start), top.at) <= nearM);
  const high = near.length ? near : runs.filter((r) => t.z[r.start]! >= top.z);
  const from = high.length ? high : runs;
  const ends = new Map<number, number>();
  for (const r of from) ends.set(r.end, (ends.get(r.end) ?? 0) + 1);
  let end = -1;
  let most = 0;
  for (const [c, k] of ends) {
    const w = k * Math.max(0, top.z - t.z[c]!);
    if (w > most) [end, most] = [c, w];
  }
  if (end < 0) for (const [c, k] of ends) if (k > most) [end, most] = [c, k];
  let best: Int32Array | null = null;
  let busiest = -1;
  for (const r of from) {
    if (r.end !== end) continue;
    let sum = 0;
    for (const c of r.path) sum += heat.get(c)!;
    if (sum > busiest) [busiest, best] = [sum, r.path];
  }
  return best ? { end, path: best } : null;
}

/**
 * The descent as drawn: `drawn` up to its point nearest `end` (it never runs past the ride-out's start and back),
 * smoothed, its last point exactly `end`, where the ride-out starts (or the base, when there's none): smoothing
 * would pull it back up (#348).
 */
export function finishDescent(drawn: [number, number][], end: [number, number], s: ToursSettings['mainLine']): [number, number][] {
  let cut = drawn.length - 1;
  for (let i = drawn.length - 2; i >= 0; i--) if (metresBetween(drawn[i]!, end) < metresBetween(drawn[cut]!, end)) cut = i;
  const raw = [...drawn.slice(0, cut + 1), end];
  const k = s.smoothPoints;
  const smooth = raw.map((_, i): [number, number] => {
    const win = raw.slice(Math.max(0, i - k), i + k + 1);
    return [win.reduce((a, p) => a + p[0], 0) / win.length, win.reduce((a, p) => a + p[1], 0) / win.length];
  });
  smooth[smooth.length - 1] = end;
  return smooth;
}
