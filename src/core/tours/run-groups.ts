// A base's runs grouped by their way down (#373, #382, ADR 0024), so each way down can be its own loop: in the first
// pass and in the cut-back's extra pass alike. A run's signature
// is the blocks of a few cells it crosses; seeds go busiest blocks first, and a run joins a seed's group when they
// share enough of the smaller signature. A group after the biggest needs enough runs, else its runs join the
// biggest. No I/O.

import type { Terrain } from './grid.ts';
import type { KeptRun } from './runs.ts';
import type { ToursSettings } from './settings.ts';

/**
 * The runs `ks` (indices into `kept`) in groups, biggest first. A group after the biggest needs `minShare` of the
 * runs and `groupMinRuns`: the mode's share, split's `groupMinShare` by default, lift's `liftGroupMinShare` (#447).
 */
export function groupsByWay(t: Terrain, kept: KeptRun[], ks: number[], s: Pick<ToursSettings, 'loops'>, minShare = s.loops.groupMinShare): number[][] {
  const L = s.loops;
  const B = L.groupBlockCells;
  const across = Math.ceil(t.w / B);
  const block = (c: number) => Math.floor(Math.floor(c / t.w) / B) * across + Math.floor((c % t.w) / B);
  const sig = new Map(ks.map((k) => [k, new Set(Array.from(kept[k]!.path, block))]));
  const count = new Map<number, number>();
  for (const k of ks) for (const b of sig.get(k)!) count.set(b, (count.get(b) ?? 0) + 1);
  // a run's weight: how many runs cross its blocks, on average; the busiest way down seeds first
  const weight = new Map(ks.map((k) => [k, [...sig.get(k)!].reduce((a, b) => a + count.get(b)!, 0) / sig.get(k)!.size]));
  const order = [...ks].sort((a, b) => weight.get(b)! - weight.get(a)!);
  const taken = new Set<number>();
  const groups: number[][] = [];
  for (const seed of order) {
    if (taken.has(seed)) continue;
    const mine = sig.get(seed)!;
    const g = order.filter((k) => {
      if (taken.has(k)) return false;
      const theirs = sig.get(k)!;
      let both = 0;
      for (const b of theirs) if (mine.has(b)) both++;
      return both / Math.min(theirs.size, mine.size) >= L.groupShare;
    });
    for (const k of g) taken.add(k);
    groups.push(g);
  }
  groups.sort((a, b) => b.length - a.length);
  const floor = Math.max(minShare * ks.length, L.groupMinRuns);
  const big = groups.filter((g, i) => i === 0 || g.length >= floor);
  for (const g of groups) if (!big.includes(g)) big[0]!.push(...g);
  return big;
}
