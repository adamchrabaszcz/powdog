// `npm run spot-check -- <file.json>`: one proposed catalogue entry checked (#272, ADR 0021): its shape
// against config/spots.schema.json, then the catalogue's checks and whether it's already there
// (src/core/spot-check.ts). Prints a short markdown report for the spot request's comment.
// Exit code: 0 ok, 1 invalid, 2 duplicate; the bot reads it, so the model never judges a duplicate itself.

import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import catalogue from '../../config/spots.json' with { type: 'json' };
import schema from '../../config/spots.schema.json' with { type: 'json' };
import { DEFAULT_SPOT_CHECK, checkNewSpot } from '../core/spot-check.ts';
import type { Catalogue, Spot } from '../core/spots.ts';

type Result = 'ok' | 'invalid' | 'duplicate';
const EXIT: Record<Result, number> = { ok: 0, invalid: 1, duplicate: 2 };

function readEntry(path: string | undefined): { entry: unknown; error: string | null } {
  if (!path) return { entry: null, error: 'usage: npm run spot-check -- <file.json> (one spot entry, a JSON object)' };
  try {
    return { entry: JSON.parse(readFileSync(path, 'utf8')) as unknown, error: null };
  } catch {
    // Never the parser's message: it quotes the file's text, which goes into a public comment.
    return { entry: null, error: `${path}: not valid JSON` };
  }
}

/** The schema's errors for one entry, checked as a catalogue of one; paths start at the entry. */
function schemaErrors(entry: unknown): string[] {
  const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
  if (validate({ spots: [entry] })) return [];
  return (validate.errors ?? []).map((e) => `${e.instancePath.replace(/^\/spots\/0/, '') || '(entry)'} ${e.message ?? 'is invalid'}`);
}

const list = (lines: string[]) => (lines.length ? lines.map((l) => `- ${l}`) : ['- none']);

function report(entry: unknown): { lines: string[]; result: Result } {
  const errors = schemaErrors(entry);
  const lines = ['### spot-check', '', '**Schema** (`config/spots.schema.json`):', ...list(errors)];
  // A wrong shape can't be compared with the catalogue: fix it first.
  if (errors.length) return { lines, result: 'invalid' };
  const check = checkNewSpot(catalogue as Catalogue, entry as Spot);
  lines.push(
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

const { entry, error } = readEntry(process.argv[2]);
const { lines, result } = error ? { lines: [error], result: 'invalid' as const } : report(entry);
console.log([...lines, '', `Result: ${result}`].join('\n'));
process.exitCode = EXIT[result];
