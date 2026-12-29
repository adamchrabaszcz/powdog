// A loop's name (#384, ADR 0024): its top's name (or its height, without one) and the side it goes down, "Szrenica
// N"; where two or more loops of a spot's file would share a name, each is numbered, the one with most runs 1. No I/O.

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

/** A loop's name before numbering: its top's name, else its height, then its side ("Szrenica N", "1362 m N"). */
export const loopName = (top: { name: string | null; ele: number }, side: DescentSide) => `${top.name ?? `${top.ele} m`} ${side}`;

/** The loops' names in their order: a name two or more share gets a number on each, 1 = most runs (a tie: the first). */
export function numberedNames(loops: readonly { name: string; runs: number }[]): string[] {
  const out = loops.map((l) => l.name);
  const byName = new Map<string, number[]>();
  loops.forEach((l, k) => byName.set(l.name, [...(byName.get(l.name) ?? []), k]));
  for (const ks of byName.values()) {
    if (ks.length < 2) continue;
    [...ks].sort((a, b) => loops[b]!.runs - loops[a]!.runs || a - b).forEach((k, n) => (out[k] = `${loops[k]!.name} ${n + 1}`));
  }
  return out;
}
