// What the spot request commands share (#272, #273, ADR 0021, 0022): the EAWS region files read from their
// folder, one entry's schema errors, and spot-check's report on one entry. `spot-check`, `spot-verify`,
// `spot-add` and `spot-set` import them, so none is written twice.

import { readFileSync, readdirSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import catalogue from '../../config/spots.json' with { type: 'json' };
import schema from '../../config/spots.schema.json' with { type: 'json' };
import { type RegionFeed, regionAt } from '../core/avalanche-region.ts';
import { DEFAULT_SPOT_CHECK, checkNewSpot } from '../core/spot-check.ts';
import type { Catalogue, Spot } from '../core/spots.ts';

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

export type CheckResult = 'ok' | 'invalid' | 'duplicate';

const list = (lines: string[]) => (lines.length ? lines.map((l) => `- ${l}`) : ['- none']);

/**
 * spot-check's markdown report on one entry (#272), its result and why it isn't ok: the schema, the EAWS region at the point (from
 * the region files in `regionsDir`), the catalogue's checks and the spots of the same name or near. `npm run
 * spot-check` prints it; `npm run spot-set` checks an entry it changed with it (#303).
 */
export function checkReport(entry: unknown, regionsDir: string, today: string): { lines: string[]; result: CheckResult; why: string[] } {
  const errors = schemaErrors(entry);
  const lines = ['### spot-check', '', '**Schema** (`config/spots.schema.json`):', ...list(errors)];
  // A wrong shape can't be compared with the catalogue: fix it first.
  if (errors.length) return { lines, result: 'invalid', why: errors };
  const spot = entry as Spot;
  const regions = readRegions(regionsDir);
  const found = 'feeds' in regions ? regionAt(spot, regions.feeds, today) : undefined;
  const check = checkNewSpot(catalogue as Catalogue, spot, DEFAULT_SPOT_CHECK, found);
  const regionLine =
    'missing' in regions ? regions.missing : found ? `feed ${found.feed}, region ${found.region} (EAWS region files, ${today})` : 'none: no EAWS bulletin covers this point';
  lines.push(
    '',
    '**Avalanche region at the point:**',
    `- ${regionLine}`,
    ...check.warnings.map((w) => `- warning: ${w}`),
    '',
    '**Catalogue checks:**',
    ...list(check.problems),
    '',
    '**Same name in the catalogue:**',
    ...list(check.sameName.map((s) => `${s.name} (\`${s.id}\`)`)),
    '',
    `**Catalogue spots within ${DEFAULT_SPOT_CHECK.listWithinKm} km** (a duplicate within ${DEFAULT_SPOT_CHECK.duplicateWithinKm} km):`,
    ...list(check.near.map((s) => `${s.name} (\`${s.id}\`): ${s.km.toFixed(1)} km`)),
  );
  const same = [...check.sameName, ...check.near.filter((s) => s.km <= DEFAULT_SPOT_CHECK.duplicateWithinKm)].map((s) => `\`${s.id}\``);
  if (check.problems.length) return { lines, result: 'invalid', why: check.problems };
  return check.duplicate ? { lines, result: 'duplicate', why: [`a duplicate of ${[...new Set(same)].join(', ')}`] } : { lines, result: 'ok', why: [] };
}
