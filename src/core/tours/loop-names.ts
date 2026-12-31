// A loop's name (#384, #426, ADR 0024): its top's name (or its height, without one), its bottom's name where it has
// one, the side it goes down and the stream it goes down where there's one, "Szrenica – Jakuszyce W via Example
// Creek"; where two or more loops of a spot's file would share a name, each gets the marked trail its ride-out
// follows, and only where that leaves a clash a number by where its descent starts, west to east, so the names don't
// move with the runs. A loop whose line comes back from the live build keeps the name it had there (#443,
// `carriedNames`). No I/O.

import { bearing } from '../spot-verify/geo.ts';
import { densify, lineDistanceM } from './geometry.ts';
import type { ToursSettings } from './settings.ts';
import type { LonLat, Mode } from './types.ts';

/**
 * The naming rules' version, in config/tours-names.json (#443). Bump it whenever the rules above change: names made
 * by other rules are then not carried, so every loop is named by the new rules once. 2 (#447): a lift loop's bottom
 * is named around the station it ends at. 3 (#457): names are numbered, and taken, within a mode.
 */
export const NAMES_VERSION = 3;

/**
 * How far a stored descent may stray from the drawn one, m (#443): a few points per loop. Lines are matched with a
 * point this far apart along both, so a share is one of length, not of the points simplification happened to keep.
 */
export const NAMES_TOLERANCE_M = 25;

/**
 * How far a descent may turn from the side its carried name says, degrees (#443): 45 is the line between two sides,
 * so a loop near it keeps its name, but a name never says a side more than 22.5° past that line.
 */
export const CARRY_SIDE_MAX_DEG = 67.5;

/** The four sides a loop goes down, clockwise from north. */
export const DESCENT_SIDES = ['N', 'E', 'S', 'W'] as const;
export type DescentSide = (typeof DESCENT_SIDES)[number];

/** The bearing from a descent's first point to its last, degrees clockwise from north. */
const descentBearing = (line: readonly LonLat[]) => {
  const [a, b] = [line[0]!, line.at(-1)!];
  return bearing({ lon: a[0], lat: a[1] }, { lon: b[0], lat: b[1] });
};

/** The side a descent goes down: of N, E, S and W, the nearest to the bearing from its first point to its last. */
export function descentSide(line: readonly LonLat[]): DescentSide {
  return DESCENT_SIDES[Math.round(descentBearing(line) / 90) % 4]!;
}

/** How far, degrees (0–180), a descent goes from a side's own bearing. */
const offSide = (line: readonly LonLat[], side: DescentSide) => {
  const d = Math.abs(descentBearing(line) - DESCENT_SIDES.indexOf(side) * 90) % 360;
  return d > 180 ? 360 - d : d;
};

/** One loop of a spot's live build, as config/tours-names.json keeps it (#443): how the next build knows it again. */
export interface NamedLoop {
  mode: Mode;
  name: string;
  /** The side its name says: the rules' when it was named, kept with the name when it's carried. */
  side: DescentSide;
  /** Its descent, [lon, lat], simplified (`NAMES_TOLERANCE_M`) and rounded to 4 decimals. */
  line: LonLat[];
}

/** A spot's last names as the build takes them: its loops and the names file's version. */
export interface LastNames {
  version: number;
  loops: NamedLoop[];
}

/**
 * A loop's name before numbering: its top's name, else its height, then its bottom's name after an en dash where it
 * has one, then its side, then the stream its descent goes down where there's one ("Szrenica – Jakuszyce W",
 * "1362 m – Example Village N via Example Creek"; "Szrenica N" without a bottom or a stream).
 */
export const loopName = (top: { name: string | null; ele: number }, bottom: string | null, side: DescentSide, via: string | null = null) =>
  `${top.name ?? `${top.ele} m`}${bottom ? ` – ${bottom}` : ''} ${side}${via ? ` via ${via}` : ''}`;

/**
 * A name as one mode has it (#457): the app lists loops under their mode's heading (Split, Lift), so names clash only
 * within a mode; where a loop leaves the app (a GPX file), its mode goes with its name.
 */
const inMode = (mode: Mode | undefined, name: string) => `${mode ?? ''}\u0000${name}`;

/** The indices of the names two or more loops of one mode share, a group per name and mode. */
function clashes(names: readonly string[], modes: readonly (Mode | undefined)[]): number[][] {
  const byName = new Map<string, number[]>();
  names.forEach((name, k) => byName.set(inMode(modes[k], name), [...(byName.get(inMode(modes[k], name)) ?? []), k]));
  return [...byName.values()].filter((ks) => ks.length >= 2);
}

/**
 * The loops' names in their order (#426). A name two or more share gets the marked trail each loop's ride-out
 * follows (`trail`), "Szrenica – Jakuszyce N via Example Creek · red trail"; where that still leaves names shared (no
 * trail, or the same), those loops get their name without it and a number by where the descent starts (`at`, its
 * first point), 1 the westernmost, a tie north to south, then the loops' order. A name no other loop has stays as it is.
 * Names are shared only within a `mode` (#457): a lift loop and a split loop may have the same name.
 */
export function numberedNames(loops: readonly { name: string; at: LonLat; trail: string | null; mode?: Mode }[]): string[] {
  const out = loops.map((l) => l.name);
  const modes = loops.map((l) => l.mode);
  for (const ks of clashes(out, modes)) for (const k of ks) if (loops[k]!.trail) out[k] = `${loops[k]!.name} · ${loops[k]!.trail}`;
  const at = (k: number) => loops[k]!.at;
  for (const ks of clashes(out, modes)) [...ks].sort((a, b) => at(a)[0] - at(b)[0] || at(b)[1] - at(a)[1] || a - b).forEach((k, n) => (out[k] = `${loops[k]!.name} ${n + 1}`));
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
 * A loop that matched none keeps its rule name; where a carried name of its mode already has it, it's numbered on:
 * "<name> 2", "<name> 3", …, or for a name the rules numbered, the next free number of its stem in its mode ("<stem> 1",
 * "<stem> 3", …); another mode's names don't count (#457).
 * An old name whose side (`side`) the new descent has turned more than `sideMaxDeg` from isn't carried: the name
 * never says a side the line no longer goes down. Each name comes back with the side it says: a carried one's, else
 * the new descent's (`descentSide`). No last names, or names made by other rules (`version`), leave the rule names.
 */
export function carriedNames(
  loops: readonly LoopToName[],
  last: LastNames | null,
  s: Pick<ToursSettings['loops'], 'copySharedM' | 'copyMaxSharedShare'>,
  version = NAMES_VERSION,
  stepM = NAMES_TOLERANCE_M,
  sideMaxDeg = CARRY_SIDE_MAX_DEG,
): { name: string; side: DescentSide }[] {
  const rule = loops.map((l) => l.name);
  const ruleSide = loops.map((l) => descentSide(l.line));
  if (!last || last.version !== version || !last.loops.length) return rule.map((name, k) => ({ name, side: ruleSide[k]! }));
  const out: ({ name: string; side: DescentSide } | null)[] = loops.map(() => null);
  const used = new Set<string>();
  const lines = loops.map((l) => even(l.line, stepM));
  const oldLines = last.loops.map((l) => even(l.line, stepM));
  const order = loops.map((_, k) => k).sort((a, b) => loops[b]!.runs - loops[a]!.runs || a - b);
  for (const k of order) {
    const loop = loops[k]!;
    let best: { old: NamedLoop; share: number } | null = null;
    for (const [j, old] of last.loops.entries()) {
      if (old.mode !== loop.mode || used.has(inMode(old.mode, old.name)) || offSide(loop.line, old.side) > sideMaxDeg) continue;
      const share = Math.min(nearShare(lines[k]!, old.line, s.copySharedM), nearShare(oldLines[j]!, loop.line, s.copySharedM));
      if (share >= s.copyMaxSharedShare && (!best || share > best.share)) best = { old, share };
    }
    if (best) {
      out[k] = { name: best.old.name, side: best.old.side };
      used.add(inMode(best.old.mode, best.old.name));
    }
  }
  // the unmatched keep their rule names where free in their mode; a clash with a carried name is numbered on
  const key = (k: number, name: string) => inMode(loops[k]!.mode, name);
  const taken = new Set([...used, ...rule.flatMap((name, k) => (out[k] === null && !used.has(key(k, name)) ? [key(k, name)] : []))]);
  return out.map((carried, k) => {
    if (carried !== null) return carried;
    const side = ruleSide[k]!;
    if (!used.has(key(k, rule[k]!))) return { name: rule[k]!, side };
    // a name the rules numbered goes on from its stem; a plain one from 2, the name itself being the first
    const stem = loops[k]!.stem ?? rule[k]!;
    let n = stem === rule[k] ? 2 : 1;
    while (taken.has(key(k, `${stem} ${n}`))) n++;
    taken.add(key(k, `${stem} ${n}`));
    return { name: `${stem} ${n}`, side };
  });
}
