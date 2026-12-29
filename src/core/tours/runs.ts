// Ways down (#337, ADR 0024): runs that carry speed downhill under friction, in rounds that lean towards earlier
// runs' marks. Each step adds the height lost and takes off friction, so a run with speed crosses a flat or slightly
// rising stretch and stops when its speed is gone. A run is kept from its start to the last cell with a way out,
// if it dropped enough by then; kept runs leave a mark worth their drop for the next rounds. Each start's run draws
// its own seeded stream (#424). No I/O.

import type { Cover } from './cover.ts';
import { DIRS, type Terrain, inside } from './grid.ts';
import type { Masks } from './masks.ts';
import type { ToursSettings } from './settings.ts';
import { STREAM, streamOf } from './starts.ts';

const G = 9.81;

/** A kept run of the last round: its cells from the start to its way out. */
export interface KeptRun {
  start: number;
  end: number;
  dropM: number;
  path: Int32Array;
}

export interface Runs {
  /** How many of the last round's kept runs passed each cell. */
  visits: Uint32Array;
  /** Per cell and direction (`DIRS`), how many of them stepped that way. */
  next: Uint32Array;
  kept: KeptRun[];
  /** Kept and dropped runs per round, for the build's log. */
  rounds: { kept: number; dropped: number }[];
}

export interface RunInputs {
  terrain: Terrain;
  masks: Pick<Masks, 'cliff' | 'town' | 'corridor'>;
  cover: Cover;
  /** Per cell, whether a run may end there (`wayOutCells`). */
  wayOut: Uint8Array;
  starts: Int32Array;
}

export function runDown(inp: RunInputs, s: Pick<ToursSettings, 'runs' | 'cover' | 'seed'>): Runs {
  const { terrain: t, masks: m, cover, wayOut, starts } = inp;
  const r = s.runs;
  // each start's run draws its own stream through every round (#424), from its cell and its number among the starts
  // there, so another start added or gone doesn't change its picks; runs still meet through the marks they leave
  const fromCell = new Map<number, number>();
  const streams = Array.from(starts, (c) => {
    const k = fromCell.get(c) ?? 0;
    fromCell.set(c, k + 1);
    return streamOf(s.seed, STREAM.run, c, k);
  });
  const turnWeights = Float64Array.from({ length: 5 }, (_, k) => r.turnWeights[k] ?? 0);
  const mark = new Float64Array(t.n);
  const visits = new Uint32Array(t.n);
  const next = new Uint32Array(t.n * 8);
  const stamp = new Int32Array(t.n).fill(-1);
  const path = new Int32Array(r.maxSteps + 2);
  const steps = new Int8Array(r.maxSteps + 2);
  const ws = new Float64Array(8);
  const after = new Float64Array(8);
  let len = 0;

  /** One run down from a cell, into `path` (and the direction of each step into `steps`). */
  const walk = (start: number, rand: () => number) => {
    len = 0;
    let x = start % t.w;
    let y = Math.floor(start / t.w);
    let dir = -1;
    let v2 = r.startSpeed2;
    for (let step = 0; step < r.maxSteps; step++) {
      const i = y * t.w + x;
      path[len++] = i;
      // the mark compared among the next cells only, not with the busiest line on the map
      let markNear = 0;
      for (let d = 0; d < 8; d++) {
        const nx = x + DIRS[d]![0];
        const ny = y + DIRS[d]![1];
        if (inside(t, nx, ny)) markNear = Math.max(markNear, mark[ny * t.w + nx]!);
      }
      let sum = 0;
      for (let d = 0; d < 8; d++) {
        ws[d] = 0;
        const nx = x + DIRS[d]![0];
        const ny = y + DIRS[d]![1];
        if (!inside(t, nx, ny)) continue;
        const j = ny * t.w + nx;
        if (m.cliff[j] || t.slope[j]! > r.maxSlopeDeg) continue;
        const dropM = t.z[i]! - t.z[j]!;
        const v2n = Math.min(r.maxSpeed2, v2 + 2 * G * dropM - 2 * cover.friction[j]! * G * t.dist[d]!);
        if (v2n <= 0) continue; // not enough speed to get there
        const drop = Math.max(dropM / t.dist[d]!, 0.01); // flat or up: only with speed, weighted low
        let w = drop ** r.dropPower * cover.factor[j]! * (t.slope[j]! > r.steepFromDeg ? r.steepWeight : 1);
        if (dir >= 0) w *= turnWeights[Math.min((d - dir + 8) % 8, (dir - d + 8) % 8)]!;
        if (markNear > 0) w *= 1 + r.markWeight * (mark[j]! / markNear); // earlier runs that led somewhere
        if (m.corridor[i] && m.corridor[j]) w *= s.cover.laneStay;
        ws[d] = w;
        after[d] = v2n;
        sum += w;
      }
      if (sum === 0) return;
      let pick = rand() * sum;
      let d = 0;
      while (d < 7 && (pick -= ws[d]!) > 0) d++;
      if (ws[d] === 0) d = ws.findIndex((v) => v > 0); // rounding at the sum's ends: never a step that wasn't allowed
      const nx = x + DIRS[d]![0];
      const ny = y + DIRS[d]![1];
      const j = ny * t.w + nx;
      steps[len - 1] = d;
      v2 = after[d]!;
      if (m.town[j] && t.slope[j]! < r.townStopMaxSlopeDeg) {
        path[len++] = j;
        return;
      }
      x = nx;
      y = ny;
      dir = d;
    }
  };

  const kept: KeptRun[] = [];
  const rounds: Runs['rounds'] = [];
  let runNo = 0;
  for (let round = 0; round < r.rounds; round++) {
    const last = round === r.rounds - 1;
    let keptNo = 0;
    let dropped = 0;
    for (let k = 0; k < starts.length; k++) {
      walk(starts[k]!, streams[k]!);
      runNo++;
      let end = len - 1;
      while (end > 0 && !wayOut[path[end]!]) end--;
      const dropM = t.z[path[0]!]! - t.z[path[end]!]!;
      if (end < r.keepMinCells || dropM < r.keepMinDropM) {
        dropped++;
        continue;
      }
      keptNo++;
      // the mark it leaves: its drop, more for every step through a corridor, so later rounds lean towards them
      let open = 0;
      for (let q = 0; q <= end; q++) if (m.corridor[path[q]!]) open++;
      const reward = (dropM / 100) * (1 + r.openBonus * (open / (end + 1)));
      for (let q = 0; q <= end; q++) {
        const i = path[q]!;
        mark[i] = mark[i]! + reward;
        if (!last) continue;
        if (stamp[i] !== runNo) {
          stamp[i] = runNo;
          visits[i] = visits[i]! + 1;
        }
        if (q < end) next[i * 8 + steps[q]!] = next[i * 8 + steps[q]!]! + 1;
      }
      if (last) kept.push({ start: path[0]!, end: path[end]!, dropM, path: path.slice(0, end + 1) });
    }
    rounds.push({ kept: keptNo, dropped });
    if (!last) for (let i = 0; i < t.n; i++) mark[i] = mark[i]! * r.markFade;
  }
  return { visits, next, kept, rounds };
}

/**
 * Two batches of runs drawn apart as one, for the ways down (#424): the counts per cell and step added, the kept
 * runs one after the other; the rounds are the first batch's.
 */
export function joinRuns(a: Runs, b: Runs): Runs {
  return {
    visits: a.visits.map((v, i) => v + b.visits[i]!),
    next: a.next.map((v, i) => v + b.next[i]!),
    kept: [...a.kept, ...b.kept],
    rounds: a.rounds,
  };
}
