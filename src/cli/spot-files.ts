// What the spot request commands share (#272, #273, ADR 0021, 0022): the EAWS region files read from their
// folder, and one entry's schema errors. `spot-check`, `spot-verify` and `spot-add` import them, so neither is
// written twice.

import { readFileSync, readdirSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import schema from '../../config/spots.schema.json' with { type: 'json' };
import type { RegionFeed } from '../core/avalanche-region.ts';

/** Where the workflow puts the region files (gitlab.com/eaws/eaws-regions at its pinned commit), from the current folder. */
export const REGIONS_DIR = 'eaws-regions/public/micro-regions';
const REGION_FILE = '_micro-regions.geojson.json';

/** Every `<feed>_micro-regions.geojson.json` in the folder, by name; a reason instead when they can't be read. */
export function readRegions(dir: string): { feeds: RegionFeed[] } | { missing: string } {
  try {
    const files = readdirSync(dir).filter((f) => f.endsWith(REGION_FILE)).sort();
    if (!files.length) return { missing: 'region files not found: not checked' };
    return {
      feeds: files.map((f) => ({
        feed: f.slice(0, -REGION_FILE.length),
        features: (JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as { features: RegionFeed['features'] }).features,
      })),
    };
  } catch (e) {
    const notFound = e instanceof Error && 'code' in e && e.code === 'ENOENT';
    return { missing: notFound ? 'region files not found: not checked' : 'region files unreadable: not checked' };
  }
}

/** The schema's errors for one entry, checked as a catalogue of one; paths start at the entry. */
export function schemaErrors(entry: unknown): string[] {
  const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
  if (validate({ spots: [entry] })) return [];
  return (validate.errors ?? []).map((e) => `${e.instancePath.replace(/^\/spots\/0/, '') || '(entry)'} ${e.message ?? 'is invalid'}`);
}
