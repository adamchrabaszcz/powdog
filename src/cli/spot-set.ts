// `npm run spot-set -- <result.md> <set.md> --out <file> --reply <file> [--regions <dir>]`: the owner's
// `/spot set` comment (#303, ADR 0022) on the bot's last result, by code, no model. The values understood
// (`parseSet`) go on the result's entry, out of `verify`, and into its source table's rows as the owner's; code's
// part of the comment, from its entry marker on, is written again (the entry, the table, spot-check's report on the
// new entry, what's left to verify), the model's part kept byte for byte. Writes the new comment body (`--out`) and
// the reply saying what it understood (`--reply`), and prints `ready` (spot-check ok, nothing left to verify,
// ICON-D2's coverage known) or `not ready`. A value refused or an entry spot-check doesn't pass: exit 1 with the
// reason, nothing written.
//
// `npm run spot-set -- --recheck <entry.json> <sources.md> <sets>`: a recheck's verified entry and its sources
// (`npm run spot-verify`'s files) with the owner's earlier `/spot set` values applied again, after the verifiers,
// so the owner's win. `<sets>` holds the comments' bodies oldest first, one JSON string per line (jq's `tojson`);
// they're applied in that order, a later value winning. A value refused is skipped with a line in the sources,
// never a failure; exit 1 only for a file it can't read.

import { readFileSync, writeFileSync } from 'node:fs';
import { type SetValue, applySet, parseSet, setTableRows, skippedNote, understood, withEntry } from '../core/spot-set.ts';
import { ENTRY_MARKER, SOURCES_END, SOURCES_START, entryBlock, entryFromComment } from '../core/spot-verify.ts';
import type { Spot } from '../core/spots.ts';
import { REGIONS_DIR, checkReport, schemaErrors } from './spot-files.ts';

/** The result comment's last line, as the spot-check workflow writes it: the accept step finds the comment by it. */
const RESULT_MARKER = '<!-- spot-check:result -->';

function option(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

const readText = (path: string | undefined): string | null => {
  try {
    return readFileSync(path ?? '', 'utf8');
  } catch {
    return null;
  }
};

/** What's left to verify, as the spot-check workflow lists it: the entry's `verify`, then ICON-D2's coverage if unknown. */
const leftOf = (entry: Spot, iconD2: boolean | null) => [...(entry.verify ?? []), ...(iconD2 === null ? ["ICON-D2's coverage"] : [])];

/** The line after the report, as the spot-check workflow writes it for an ok check. */
const leftLine = (left: string[]) =>
  left.length
    ? `**Still to verify:** ${left.join(', ')}. \`/spot accept\` opens the pull request anyway, or \`/spot <notes>\` corrects the request.`
    : 'Everything is verified: a pull request opens next.';

interface SetDone {
  body: string;
  reply: string;
  ready: boolean;
}

/** The result comment with the set's values, or why nothing is set; never the comment's own text beyond the owner's values. */
function setOnResult(result: string, setBody: string, regionsDir: string, today: string): SetDone | { error: string } {
  const parsed = parseSet(setBody);
  if (parsed.errors.length) return { error: parsed.errors.join('; ') };
  if (!parsed.values.length) return { error: 'no value to set' };
  const read = entryFromComment(result);
  if ('error' in read) return read;
  if (schemaErrors(read.entry).length) return { error: "the result's entry doesn't match config/spots.schema.json: `/spot <notes>` checks the request again" };
  const entry = applySet(read.entry as Spot, parsed.values);
  const check = checkReport(entry, regionsDir, today);
  if (check.result !== 'ok') return { error: `with these values the entry doesn't pass spot-check (${check.result}): ${check.why.join('; ')}` };
  const start = result.lastIndexOf(SOURCES_START);
  const end = result.indexOf(SOURCES_END, start);
  if (start < 0 || end < 0) return { error: 'the result has no source table (its markers are missing)' };
  const table = setTableRows(result.slice(start, end + SOURCES_END.length), parsed.values, entry);
  if ('error' in table) return table;
  const left = leftOf(entry, read.iconD2);
  const line = leftLine(left);
  const code = [entryBlock(entry), table.markdown, [...check.lines, '', 'Result: ok'].join('\n'), line, RESULT_MARKER].join('\n\n');
  return {
    // The model's part as it is: up to the last entry marker, where code's part starts.
    body: `${result.slice(0, result.lastIndexOf(ENTRY_MARKER))}${code}\n`,
    reply: `✏️ Set by \`/spot set\`, no model:\n${understood(parsed.values)}\n\n${line}`,
    ready: left.length === 0,
  };
}

function set(args: string[]): void {
  const [resultFile, setFile] = args.filter((a, i) => !a.startsWith('--') && !['--out', '--reply', '--regions'].includes(args[i - 1] ?? ''));
  const out = option(args, '--out');
  const replyFile = option(args, '--reply');
  const result = readText(resultFile);
  const setBody = readText(setFile);
  if (result === null || setBody === null || !out || !replyFile) {
    console.log('usage: npm run spot-set -- <result.md> <set.md> --out <file> --reply <file> [--regions <dir>]');
    process.exitCode = 1;
    return;
  }
  const done = setOnResult(result, setBody, option(args, '--regions') ?? REGIONS_DIR, new Date().toISOString().slice(0, 10));
  if ('error' in done) {
    console.log(done.error);
    process.exitCode = 1;
    return;
  }
  writeFileSync(out, done.body);
  writeFileSync(replyFile, `${done.reply}\n`);
  console.log(done.ready ? 'ready' : 'not ready');
}

/** The comments' bodies, one JSON string per line; a line that isn't one is a note, never a failure. */
function bodiesOf(text: string): { bodies: string[]; notes: string[] } {
  const bodies: string[] = [];
  const notes: string[] = [];
  for (const line of text.split('\n').filter((l) => l.trim())) {
    try {
      const body = JSON.parse(line) as unknown;
      if (typeof body === 'string') bodies.push(body);
      else notes.push(skippedNote('a comment that couldn’t be read'));
    } catch {
      notes.push(skippedNote('a comment that couldn’t be read'));
    }
  }
  return { bodies, notes };
}

function recheck(args: string[]): void {
  const [entryFile, sourcesFile, setsFile] = args.filter((a) => a !== '--recheck');
  const entryText = readText(entryFile);
  const sourcesText = readText(sourcesFile);
  const setsText = readText(setsFile);
  let entry: Spot | null = null;
  try {
    entry = entryText === null ? null : (JSON.parse(entryText) as Spot);
  } catch {
    entry = null;
  }
  if (!entry || sourcesText === null || setsText === null) {
    console.log('usage: npm run spot-set -- --recheck <entry.json> <sources.md> <sets> (the sets: one JSON string per line)');
    process.exitCode = 1;
    return;
  }
  const { bodies, notes } = bodiesOf(setsText);
  if (!bodies.length && !notes.length) return;
  let sources = sourcesText;
  for (const body of bodies) {
    const parsed = parseSet(body);
    notes.push(...parsed.errors.map(skippedNote));
    const values: SetValue[] = parsed.values;
    if (!values.length) continue;
    entry = applySet(entry, values);
    const table = setTableRows(sources, values, entry);
    if ('error' in table) notes.push(skippedNote(table.error));
    else sources = table.markdown;
  }
  const withNew = withEntry(sources, entry);
  if ('error' in withNew) notes.push(skippedNote(withNew.error));
  else sources = withNew.markdown;
  writeFileSync(entryFile!, `${JSON.stringify(entry, null, 2)}\n`);
  writeFileSync(sourcesFile!, notes.length ? `${sources.replace(/\n*$/, '')}\n\n${notes.join('\n\n')}\n` : sources);
}

const args = process.argv.slice(2);
if (args[0] === '--recheck') recheck(args);
else set(args);
