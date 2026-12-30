// A loop's name (#384, #426, ADR 0024): its top's name (or its height, without one), its bottom's name where it has
// one, the side it goes down and the stream it goes down where there's one, "Szrenica – Jakuszyce W via Example
// Creek"; where two or more loops of a spot's file would share a name, each gets the marked trail its ride-out
// follows, and only where that leaves a clash a number by where its descent starts, west to east, so the names don't
// move with the runs. No I/O.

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
