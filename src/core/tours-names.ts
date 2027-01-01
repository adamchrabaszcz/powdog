// The loops' last names, config/tours-names.json (#443, ADR 0024): per spot, each loop of its live build with its
// mode, name and descent, simplified. The tours build reads it, so a loop whose line comes back keeps the name it had
// (`carriedNames`, loop-names.ts), and the tours workflow's pull request writes it next to config/tours-builds.json.
// Committed, so a renamed loop shows in the pull request's diff. One shape for both, its JSON Schema
// (config/tours-names.schema.json) checked against it in the tests. Outside src/core/tours/ on purpose, as
// tours-builds.ts: a change here rebuilds no spot. The Worker reads only its names, to tell the admin which reported
// loops are gone (#365, ADR 0026). No I/O.

import { simplifyIndices } from './tours/geometry.ts';
import { DESCENT_SIDES, type DescentSide, type LastNames, NAMES_TOLERANCE_M, type NamedLoop } from './tours/loop-names.ts';
import type { ToursFile } from './tours/tours-file.ts';
import { MODES, type LonLat, type Mode } from './tours/types.ts';

// the shapes `carriedNames` takes, declared with it: one source, and no import back out of src/core/tours/
export type { LastNames, NamedLoop };

/** A loop's fields, in their order in the file; the schema names the same (a test checks). */
export const NAMED_LOOP_FIELDS = ['mode', 'name', 'side', 'line'] as const satisfies readonly (keyof NamedLoop)[];

export interface ToursNames {
  /** The naming rules' version the names were made with (`NAMES_VERSION`): another version's names aren't carried. */
  version: number;
  /** Per catalogue spot id, its live build's loops, in the file's order. */
  spots: Record<string, NamedLoop[]>;
}

const SPOT_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const isPoint = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every((v) => typeof v === 'number' && Number.isFinite(v));
const isLoop = (l: unknown): l is NamedLoop => {
  if (typeof l !== 'object' || l === null) return false;
  const { mode, name, side, line, ...rest } = l as Record<string, unknown>;
  return (
    Object.keys(rest).length === 0 &&
    MODES.includes(mode as Mode) &&
    typeof name === 'string' &&
    name !== '' &&
    DESCENT_SIDES.includes(side as DescentSide) &&
    Array.isArray(line) &&
    line.length >= 2 &&
    line.every(isPoint)
  );
};

/** A spot's loops as a file holds them, or null when they don't read as such. */
export const namedLoopsOf = (value: unknown): NamedLoop[] | null => (Array.isArray(value) && value.every(isLoop) ? value : null);

/** A parsed names file, or null when it isn't one: a bad file is no names, never a crash. */
export function namesOf(value: unknown): ToursNames | null {
  if (typeof value !== 'object' || value === null) return null;
  const { version, spots } = value as { version?: unknown; spots?: unknown };
  if (!Number.isInteger(version) || typeof spots !== 'object' || spots === null || Array.isArray(spots)) return null;
  const out: Record<string, NamedLoop[]> = {};
  for (const [id, loops] of Object.entries(spots)) {
    const ok = namedLoopsOf(loops);
    if (!SPOT_ID.test(id) || !ok) return null;
    out[id] = ok;
  }
  return { version: version as number, spots: out };
}

/** A spot's last names, or null: only the file's own entries, never an inherited name. */
export const lastNamesOf = (names: ToursNames | null, spot: string): LastNames | null =>
  names && Object.hasOwn(names.spots, spot) ? { version: names.version, loops: names.spots[spot]! } : null;

const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** A built file's loops as the names file keeps them: each `loop-main`'s mode, name, the side it says, and descent, 2D, simplified and rounded. */
export function namedLoops(file: ToursFile, tolM = NAMES_TOLERANCE_M): NamedLoop[] {
  return file.features
    .filter((f) => f.properties.layer === 'loop-main')
    .map((f) => {
      const coords = f.geometry.coordinates as [number, number, ...number[]][];
      const kept = simplifyIndices(coords, tolM).map((k): LonLat => [round4(coords[k]![0]), round4(coords[k]![1])]);
      // rounding can make two kept points one; a line keeps at least its two ends
      const line = kept.filter((p, k) => k === 0 || p[0] !== kept[k - 1]![0] || p[1] !== kept[k - 1]![1]);
      return { mode: f.properties.mode as Mode, name: f.properties.name as string, side: f.properties.nameSide as DescentSide, line: line.length >= 2 ? line : [kept[0]!, kept.at(-1)!] };
    });
}
