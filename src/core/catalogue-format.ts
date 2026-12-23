// config/spots.json and config/models.json written in their own layout (#273, ADR 0022), so a spot added by
// `npm run spot-add` changes only its own lines: two-space indents, an object of plain values or a list of them
// on one line, everything else one entry per line. No I/O.

import { type Catalogue, SPOT_FIELDS, type Spot } from './spots.ts';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const isScalar = (v: Json) => v === null || typeof v !== 'object';
const pad = (depth: number) => '  '.repeat(depth);
const one = (v: Json) => JSON.stringify(v);

function format(v: Json, depth: number): string {
  if (Array.isArray(v)) {
    if (v.every(isScalar)) return `[${v.map(one).join(', ')}]`;
    return `[\n${v.map((x) => `${pad(depth + 1)}${format(x, depth + 1)}`).join(',\n')}\n${pad(depth)}]`;
  }
  if (v !== null && typeof v === 'object') {
    const entries = Object.entries(v);
    if (!entries.length) return '{}';
    if (entries.every(([, x]) => isScalar(x))) return `{ ${entries.map(([k, x]) => `${one(k)}: ${one(x)}`).join(', ')} }`;
    return `{\n${entries.map(([k, x]) => `${pad(depth + 1)}${one(k)}: ${format(x, depth + 1)}`).join(',\n')}\n${pad(depth)}}`;
  }
  return one(v);
}

/** config/spots.json's text, ending in a new line. */
export const formatSpots = (catalogue: Catalogue & { $schema?: string }) => `${format(catalogue as unknown as Json, 0)}\n`;

/** config/models.json's shape, as far as adding a spot reads it. */
export interface ModelsFile {
  expectedGaps: Record<string, { notAt: string[] } & Record<string, unknown>>;
}

/** config/models.json's text, ending in a new line. */
export const formatModels = (models: ModelsFile) => `${format(models as unknown as Json, 0)}\n`;

/** The entry's fields in the catalogue's order (`SPOT_FIELDS`), so it reads like its neighbours. */
function inFieldOrder(entry: Spot): Spot {
  const fields = entry as unknown as Record<string, unknown>;
  const known = SPOT_FIELDS.filter((f) => f in fields);
  const rest = Object.keys(fields).filter((f) => !(SPOT_FIELDS as readonly string[]).includes(f));
  return Object.fromEntries([...known, ...rest].map((f) => [f, fields[f]])) as unknown as Spot;
}

/** The catalogue with the entry after the last spot of its country, else at the end. */
export function addSpot<C extends Catalogue>(catalogue: C, entry: Spot): C {
  const spots = [...catalogue.spots];
  const last = spots.map((s) => s.country).lastIndexOf(entry.country);
  spots.splice(last < 0 ? spots.length : last + 1, 0, inFieldOrder(entry));
  return { ...catalogue, spots };
}

/**
 * The catalogue with the spot of the entry's id replaced where it is, in the catalogue's field order (#309: a
 * `/spot set` on the spot's open pull request); null when the catalogue has no spot of that id.
 */
export function replaceSpot<C extends Catalogue>(catalogue: C, entry: Spot): C | null {
  const at = catalogue.spots.findIndex((s) => s.id === entry.id);
  if (at < 0) return null;
  const spots = [...catalogue.spots];
  spots[at] = inFieldOrder(entry);
  return { ...catalogue, spots };
}

/** The models whose area a spot outside ICON-D2's is listed in: the deterministic run and its ensemble (#102). */
export const ICON_D2_MODELS = ['icon_d2', 'icon_d2_eps'] as const;

/** config/models.json with the spot in `notAt` of ICON-D2 and its ensemble, in the catalogue's order. */
export function addIconD2Gap(models: ModelsFile, spotId: string, catalogue: Catalogue): ModelsFile {
  const expectedGaps = { ...models.expectedGaps };
  for (const model of ICON_D2_MODELS) {
    const gap = expectedGaps[model];
    if (!gap) continue;
    const listed = new Set([...gap.notAt, spotId]);
    expectedGaps[model] = { ...gap, notAt: catalogue.spots.map((s) => s.id).filter((id) => listed.has(id)) };
  }
  return { ...models, expectedGaps };
}
