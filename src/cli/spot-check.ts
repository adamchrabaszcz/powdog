// `npm run spot-check -- <file.json> [--regions <dir>]`: one proposed catalogue entry checked (#272,
// ADR 0021): its shape against config/spots.schema.json, the EAWS micro-region at its point, then the
// catalogue's checks and whether it's already there (src/core/spot-check.ts). Prints a short markdown
// report for the spot request's comment. Exit code: 0 ok, 1 invalid, 2 duplicate; the bot reads it,
// so the model never judges a duplicate or a region itself.

import { readFileSync } from 'node:fs';
import catalogue from '../../config/spots.json' with { type: 'json' };
import { regionAt } from '../core/avalanche-region.ts';
import { DEFAULT_SPOT_CHECK, checkNewSpot } from '../core/spot-check.ts';
import type { Catalogue, Spot } from '../core/spots.ts';
import { REGIONS_DIR, readRegions, schemaErrors } from './spot-files.ts';

type Result = 'ok' | 'invalid' | 'duplicate';
const EXIT: Record<Result, number> = { ok: 0, invalid: 1, duplicate: 2 };

function readEntry(path: string | undefined): { entry: unknown; error: string | null } {
  if (!path) return { entry: null, error: 'usage: npm run spot-check -- <file.json> [--regions <dir>] (one spot entry, a JSON object)' };
  try {
    return { entry: JSON.parse(readFileSync(path, 'utf8')) as unknown, error: null };
  } catch {
    // Never the parser's message: it quotes the file's text, which goes into a public comment.
    return { entry: null, error: `${path}: not valid JSON` };
  }
}

const list = (lines: string[]) => (lines.length ? lines.map((l) => `- ${l}`) : ['- none']);

function report(entry: unknown, regionsDir: string, today: string): { lines: string[]; result: Result } {
  const errors = schemaErrors(entry);
  const lines = ['### spot-check', '', '**Schema** (`config/spots.schema.json`):', ...list(errors)];
  // A wrong shape can't be compared with the catalogue: fix it first.
  if (errors.length) return { lines, result: 'invalid' };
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
  return { lines, result: check.problems.length ? 'invalid' : check.duplicate ? 'duplicate' : 'ok' };
}

// The entry's file is the one argument that isn't `--regions <dir>`.
const args = process.argv.slice(2);
const at = args.indexOf('--regions');
const regionsDir = at >= 0 ? (args[at + 1] ?? REGIONS_DIR) : REGIONS_DIR;
const file = args.find((_, i) => at < 0 || (i !== at && i !== at + 1));
const { entry, error } = readEntry(file);
const today = new Date().toISOString().slice(0, 10);
const { lines, result } = error ? { lines: [error], result: 'invalid' as const } : report(entry, regionsDir, today);
console.log([...lines, '', `Result: ${result}`].join('\n'));
process.exitCode = EXIT[result];
