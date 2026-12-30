// A loop's name (#384, #426, ADR 0024): its top's name (or its height, without one), its bottom's name where it has
// one, the side it goes down and the stream it goes down where there's one, "Szrenica – Jakuszyce W via Example
// Creek"; where two or more loops of a spot's file would share a name, each gets the marked trail its ride-out
// follows, and only where that leaves a clash a number by where its descent starts, west to east, so the names don't
// move with the runs. A loop whose line comes back from the live build keeps the name it had there (#443,
// `carriedNames`). No I/O.

import { bearing } from '../spot-verify/geo.ts';
import type { LastNames } from '../tours-names.ts';
import { densify, lineDistanceM } from './geometry.ts';
import type { ToursSettings } from './settings.ts';
import type { LonLat, Mode } from './types.ts';

/**
 * The naming rules' version, in config/tours-names.json (#443). Bump it whenever the rules above change: names made
 * by other rules are then not carried, so every loop is named by the new rules once.
 */
export const NAMES_VERSION = 1;

/**
 * How far a stored descent may stray from the drawn one, m (#443): a few points per loop. Lines are matched with a
 * point this far apart along both, so a share is one of length, not of the points simplification happened to keep.
 */
export const NAMES_TOLERANCE_M = 25;

/** The four sides a loop goes down, clockwise from north. */
export const DESCENT_SIDES = ['N', 'E', 'S', 'W'] as const;
export type DescentSide = (typeof DESCENT_SIDES)[number];

/** The side a descent goes down: of N, E, S and W, the nearest to the bearing from its first point to its last. */
export function descentSide(line: readonly LonLat[]): DescentSide {
  const [a, b] = [line[0]!, line.at(-1)!];
  const deg = bearing({ lon: a[0], lat: a[1] }, { lon: b[0], lat: b[1] });
  return DESCENT_SIDES[Math.round(deg / 90) % 4]!;
}

/**
 * A loop's name before numbering: its top's name, else its height, then its bottom's name after an en dash where it
 * has one, then its side, then the stream its descent goes down where there's one ("Szrenica – Jakuszyce W",
 * "1362 m – Example Village N via Example Creek"; "Szrenica N" without a bottom or a stream).
 */
export const loopName = (top: { name: string | null; ele: number }, bottom: string | null, side: DescentSide, via: string | null = null) =>
  `${top.name ?? `${top.ele} m`}${bottom ? ` – ${bottom}` : ''} ${side}${via ? ` via ${via}` : ''}`;

/** The indices of the names two or more share, a group per name. */
function clashes(names: readonly string[]): number[][] {
  const byName = new Map<string, number[]>();
  names.forEach((name, k) => byName.set(name, [...(byName.get(name) ?? []), k]));
  return [...byName.values()].filter((ks) => ks.length >= 2);
}

/**
 * The loops' names in their order (#426). A name two or more share gets the marked trail each loop's ride-out
 * follows (`trail`), "Szrenica – Jakuszyce N via Example Creek · red trail"; where that still leaves names shared (no
 * trail, or the same), those loops get their name without it and a number by where the descent starts (`at`, its
 * first point), 1 the westernmost, a tie north to south, then the loops' order. A name no other loop has stays as it is.
 */
export function numberedNames(loops: readonly { name: string; at: LonLat; trail: string | null }[]): string[] {
  const out = loops.map((l) => l.name);
  for (const ks of clashes(out)) for (const k of ks) if (loops[k]!.trail) out[k] = `${loops[k]!.name} · ${loops[k]!.trail}`;
  const at = (k: number) => loops[k]!.at;
  for (const ks of clashes(out)) [...ks].sort((a, b) => at(a)[0] - at(b)[0] || at(b)[1] - at(a)[1] || a - b).forEach((k, n) => (out[k] = `${loops[k]!.name} ${n + 1}`));
  return out;
}

/** The share of `points` within `withinM` of `line`, point to line: the other side may be simplified. */
const nearShare = (points: readonly LonLat[], line: readonly LonLat[], withinM: number) => points.filter((p) => lineDistanceM(p, line) <= withinM).length / points.length;
/** A line with a point every `stepM`: a stored line keeps only the points simplification left. */
const even = (line: readonly LonLat[], stepM: number): LonLat[] => densify([...line], stepM);

/**
 * A new loop to name: its mode, its descent, its runs and its name by the rules (after `numberedNames`); `stem`, its
 * name before `numberedNames` gave it a number, when it did: a loop numbered on is "<stem> <n>", never "… 2 2".
 */
export interface LoopToName {
  mode: Mode;
  line: readonly LonLat[];
  runs: number;
  name: string;
  stem?: string;
}

/**
 * The loops' final names (#443): a loop whose line comes back from the live build keeps the name it had there. A new
 * loop matches an old one of the same mode when at least `copyMaxSharedShare` of its descent lies within
 * `copySharedM` of the old line, and as much of the old line within that of its descent, both by length (a point
 * every `stepM` along each): both ways, so a short spur can't take a long loop's name. The busiest loops choose first (a tie: their order), each taking the unused old
 * loop it shares most with (the smaller of the two shares; a tie: the old file's order); each old name is used once.
 * A loop that matched none keeps its rule name; where a carried name already has it, it's numbered on: "<name> 2",
 * "<name> 3", …, or for a name the rules numbered, the next free number of its stem ("<stem> 1", "<stem> 3", …).
 * No last names, or names made by other rules (`version`), leave the rule names.
 */
export function carriedNames(
  loops: readonly LoopToName[],
  last: LastNames | null,
  s: Pick<ToursSettings['loops'], 'copySharedM' | 'copyMaxSharedShare'>,
  version = NAMES_VERSION,
  stepM = NAMES_TOLERANCE_M,
): string[] {
  const rule = loops.map((l) => l.name);
  if (!last || last.version !== version || !last.loops.length) return rule;
  const out: (string | null)[] = loops.map(() => null);
  const used = new Set<string>();
  const lines = loops.map((l) => even(l.line, stepM));
  const oldLines = last.loops.map((l) => even(l.line, stepM));
  const order = loops.map((_, k) => k).sort((a, b) => loops[b]!.runs - loops[a]!.runs || a - b);
  for (const k of order) {
    const loop = loops[k]!;
    let best: { name: string; share: number } | null = null;
    for (const [j, old] of last.loops.entries()) {
      if (old.mode !== loop.mode || used.has(old.name)) continue;
      const share = Math.min(nearShare(lines[k]!, old.line, s.copySharedM), nearShare(oldLines[j]!, loop.line, s.copySharedM));
      if (share >= s.copyMaxSharedShare && (!best || share > best.share)) best = { name: old.name, share };
    }
    if (best) {
      out[k] = best.name;
      used.add(best.name);
    }
  }
  // the unmatched keep their rule names where free; a clash with a carried name is numbered on
  const taken = new Set([...used, ...rule.filter((name, k) => out[k] === null && !used.has(name))]);
  return out.map((name, k) => {
    if (name !== null) return name;
    if (!used.has(rule[k]!)) return rule[k]!;
    // a name the rules numbered goes on from its stem; a plain one from 2, the name itself being the first
    const stem = loops[k]!.stem ?? rule[k]!;
    let n = stem === rule[k] ? 2 : 1;
    while (taken.has(`${stem} ${n}`)) n++;
    taken.add(`${stem} ${n}`);
    return `${stem} ${n}`;
  });
}
