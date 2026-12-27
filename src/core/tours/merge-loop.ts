// A loop's descent as one line (#337, the approved design's "descent"): from the top down, each height band's
// centre of the loop's lines weighted by their runs, only from points near the band above so stray runs don't pull
// it off, down to where the ride-out starts (or the base, when there's none), then smoothed, its last point kept
// exactly there so the ride-out carries on from it (#348). No I/O.

import { metresBetween } from './geometry.ts';
import { type Terrain, cellLonLat, heightAt } from './grid.ts';
import type { LoopLine } from './loops.ts';
import type { ToursSettings } from './settings.ts';

export function mainDescent(t: Terrain, lines: LoopLine[], end: [number, number], s: ToursSettings['mainLine']): [number, number][] {
  const bands = new Map<number, { p: [number, number]; w: number }[]>();
  for (const l of lines)
    for (const c of l.cells) {
      const b = Math.round(t.z[c]! / s.bandM);
      const list = bands.get(b) ?? [];
      list.push({ p: cellLonLat(t, c), w: l.runs });
      bands.set(b, list);
    }
  const endM = heightAt(t, end[0], end[1]);
  const raw: [number, number][] = [];
  for (const [b, pts] of [...bands.entries()].sort((x, y) => y[0] - x[0])) {
    if (b * s.bandM < endM) break;
    const prev = raw.at(-1);
    const near = prev ? pts.filter((q) => metresBetween(q.p, prev) <= s.nearM) : pts;
    const sw = near.reduce((a, q) => a + q.w, 0);
    if (!sw) continue;
    raw.push([near.reduce((a, q) => a + q.p[0] * q.w, 0) / sw, near.reduce((a, q) => a + q.p[1] * q.w, 0) / sw]);
  }
  raw.push(end);
  const k = s.smoothPoints;
  const smooth = raw.map((_, i): [number, number] => {
    const win = raw.slice(Math.max(0, i - k), i + k + 1);
    return [win.reduce((a, p) => a + p[0], 0) / win.length, win.reduce((a, p) => a + p[1], 0) / win.length];
  });
  // the descent ends where the ride-out starts (#348): smoothing would pull its last point back up the line
  smooth[smooth.length - 1] = end;
  return smooth;
}
