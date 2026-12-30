// A loop's name (#384, #426, ADR 0024): its top's name (or its height, without one), its bottom's name where it has
// one and the side it goes down, "Szrenica – Jakuszyce W"; where two or more loops of a spot's file would share a
// name, each is numbered by where its descent starts, west to east, so the numbers don't move with the runs. No I/O.

import { bearing } from '../spot-verify/geo.ts';
import type { LonLat } from './types.ts';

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
 * has one, then its side ("Szrenica – Jakuszyce W", "1362 m – Example Village N"; "Szrenica N" without a bottom).
 */
export const loopName = (top: { name: string | null; ele: number }, bottom: string | null, side: DescentSide) =>
  `${top.name ?? `${top.ele} m`}${bottom ? ` – ${bottom}` : ''} ${side}`;

/**
 * The loops' names in their order: a name two or more share gets a number on each by where the loop's descent
 * starts (`at`, its first point), 1 the westernmost; a tie north to south, then the loops' order (#426).
 */
export function numberedNames(loops: readonly { name: string; at: LonLat }[]): string[] {
  const out = loops.map((l) => l.name);
  const byName = new Map<string, number[]>();
  loops.forEach((l, k) => byName.set(l.name, [...(byName.get(l.name) ?? []), k]));
  for (const ks of byName.values()) {
    if (ks.length < 2) continue;
    const at = (k: number) => loops[k]!.at;
    [...ks].sort((a, b) => at(a)[0] - at(b)[0] || at(b)[1] - at(a)[1] || a - b).forEach((k, n) => (out[k] = `${loops[k]!.name} ${n + 1}`));
  }
  return out;
}
