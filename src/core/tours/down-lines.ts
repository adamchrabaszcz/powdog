// The massif's ways down as lines (#337, ADR 0024): each busy cell to its busiest next cell, chained, split into a
// new piece where the count jumps so a line's width follows it; short thin chains are noise and go. Each piece
// says how many runs took it and which top most of them came from (for the page's massif filter). No I/O.

import { DIRS, type Terrain } from './grid.ts';
import type { KeptRun, Runs } from './runs.ts';
import type { ToursSettings } from './settings.ts';

export interface DownLine {
  cells: number[];
  /** The median of its cells' run counts. */
  runs: number;
  /** The index of the top most of its runs started nearest to, or -1. */
  top: number;
}

/** Each busy cell's busiest next cell, when that one is busy too; -1 where none. */
function successors(t: Terrain, runs: Pick<Runs, 'visits' | 'next'>, minCount: number): Int32Array {
  const succ = new Int32Array(t.n).fill(-1);
  for (let i = 0; i < t.n; i++) {
    if (runs.visits[i]! < minCount) continue;
    let best = -1;
    let bestN = 0;
    for (let d = 0; d < 8; d++) {
      const v = runs.next[i * 8 + d]!;
      if (v > bestN) {
        bestN = v;
        best = d;
      }
    }
    if (best < 0) continue;
    const j = (Math.floor(i / t.w) + DIRS[best]![1]) * t.w + (i % t.w) + DIRS[best]![0];
    if (runs.visits[j]! >= minCount) succ[i] = j;
  }
  return succ;
}

const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;

export function downLines(t: Terrain, runs: Pick<Runs, 'visits' | 'next'>, s: ToursSettings['down']): DownLine[] {
  const { visits } = runs;
  const succ = successors(t, runs, s.lineMinCount);
  const hasUp = new Uint8Array(t.n);
  for (let i = 0; i < t.n; i++) if (succ[i]! >= 0) hasUp[succ[i]!] = 1;
  const done = new Uint8Array(t.n);
  const pieces: (DownLine & { chainCells: number })[] = [];
  const emit = (cells: number[]) => {
    if (cells.length >= 2) pieces.push({ cells, runs: median(cells.map((c) => visits[c]!)), top: -1, chainCells: 0 });
  };
  for (let i = 0; i < t.n; i++) {
    if (visits[i]! < s.lineMinCount || hasUp[i] || done[i]) continue;
    let cells = [i];
    let c = i;
    let chainCells = 1;
    const firstPiece = pieces.length;
    done[i] = 1;
    while (succ[c]! >= 0) {
      const n = succ[c]!;
      const ratio = visits[n]! / visits[cells[0]!]!;
      chainCells++;
      cells.push(n);
      // a new piece where the count changes, so the width follows it
      if (ratio > s.splitAbove || ratio < s.splitBelow) {
        emit(cells);
        cells = [n];
      }
      if (done[n]) break;
      done[n] = 1;
      c = n;
    }
    emit(cells);
    for (let p = firstPiece; p < pieces.length; p++) pieces[p]!.chainCells = chainCells;
  }
  // a whole chain shorter than the minimum goes when it's also thin (its pieces go with it)
  return pieces.filter((l) => l.chainCells >= s.lineMinCells || l.runs >= s.lineMinCount * 4).map(({ cells, runs: n, top }) => ({ cells, runs: n, top }));
}

/**
 * Each line's top: the one most of the runs through its middle cell started from. `runTop` is each kept run's top
 * (by index, -1 for none), in the order of `kept`.
 */
export function withTops(lines: DownLine[], kept: KeptRun[], runTop: Int32Array): DownLine[] {
  const middle = new Map<number, number[]>();
  lines.forEach((l, k) => {
    const c = l.cells[Math.floor(l.cells.length / 2)]!;
    middle.set(c, [...(middle.get(c) ?? []), k]);
  });
  const counts = lines.map(() => new Map<number, number>());
  kept.forEach((run, r) => {
    const top = runTop[r]!;
    if (top < 0) return;
    const seen = new Set<number>();
    for (const c of run.path) {
      const at = middle.get(c);
      if (!at || seen.has(c)) continue;
      seen.add(c);
      for (const k of at) counts[k]!.set(top, (counts[k]!.get(top) ?? 0) + 1);
    }
  });
  return lines.map((l, k) => {
    let top = -1;
    let most = 0;
    for (const [tp, n] of counts[k]!) if (n > most || (n === most && tp < top)) [top, most] = [tp, n];
    return { ...l, top };
  });
}
