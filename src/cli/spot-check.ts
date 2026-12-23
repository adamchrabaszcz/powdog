// `npm run spot-check -- <file.json> [--regions <dir>]`: one proposed catalogue entry checked (#272,
// ADR 0021): its shape against config/spots.schema.json, the EAWS micro-region at its point, then the
// catalogue's checks and whether it's already there (src/core/spot-check.ts). Prints a short markdown
// report for the spot request's comment (`checkReport`, spot-files.ts). Exit code: 0 ok, 1 invalid,
// 2 duplicate; the bot reads it, so the model never judges a duplicate or a region itself.

import { readFileSync } from 'node:fs';
import { type CheckResult, REGIONS_DIR, checkReport } from './spot-files.ts';

const EXIT: Record<CheckResult, number> = { ok: 0, invalid: 1, duplicate: 2 };

function readEntry(path: string | undefined): { entry: unknown; error: string | null } {
  if (!path) return { entry: null, error: 'usage: npm run spot-check -- <file.json> [--regions <dir>] (one spot entry, a JSON object)' };
  try {
    return { entry: JSON.parse(readFileSync(path, 'utf8')) as unknown, error: null };
  } catch {
    // Never the parser's message: it quotes the file's text, which goes into a public comment.
    return { entry: null, error: `${path}: not valid JSON` };
  }
}

// The entry's file is the one argument that isn't `--regions <dir>`.
const args = process.argv.slice(2);
const at = args.indexOf('--regions');
const regionsDir = at >= 0 ? (args[at + 1] ?? REGIONS_DIR) : REGIONS_DIR;
const file = args.find((_, i) => at < 0 || (i !== at && i !== at + 1));
const { entry, error } = readEntry(file);
const today = new Date().toISOString().slice(0, 10);
const { lines, result } = error ? { lines: [error], result: 'invalid' as const } : checkReport(entry, regionsDir, today);
console.log([...lines, '', `Result: ${result}`].join('\n'));
process.exitCode = EXIT[result];
