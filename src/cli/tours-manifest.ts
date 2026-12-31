// `npm run --silent tours-manifest -- …`: the tours workflow's manifest and its pull request's table (#353, ADR 0025).
// Four uses, each one step of the workflow's `retry-plan` or `pr` job, run from the repository's folder:
//   `--retry --spots "<ids>" [--artifacts <folder>] --plan <file>`: the spots to build once more (#367), those
//     Overpass never answered for, as the plan's entries `[{ id, tiles }]` in JSON (`retrySpots`); `[]` when none.
//     `--plan`: the plan's build list, as the build matrix had it.
//   `--run <id> --spots "<ids>" [--artifacts <folder>] --keys`: the files to upload, one line per spot built, tab
//     separated: id, local file, bucket key (`buildKey`).
//   `--run <id> --spots "<ids>" [--artifacts <folder>] [--upload-failed <file>] --body <file>`: writes
//     config/tours-builds.json, from the one there and the run's results, config/tours-names.json the same way (#443:
//     each built spot's loops from its result's `names`), and the table for the pull request into the body file, with
//     the loops that came and went per spot under it (#455);
//     prints { built, failed: [{ id, reason, retried? }], removed } as JSON.
//   `--prune <file> --manifest <file> [--manifest <file> …]`: of the run folders listed in the file (`builds/<run>/`,
//     as the bucket lists them), those to delete: named in no manifest given and not among the newest `KEEP_RUNS`.
// `--spots`: the ids the plan built; `--artifacts`: the build jobs' artifacts, merged (`tours-out/<id>.json`,
// `tours-result/<id>.json`, a retried spot's replacing its first); `--upload-failed`: the ids whose upload failed,
// one a line. A spot is built when its result says so and its file is there and reads as its own; else it failed
// and its previous build stays. Spots no longer in config/spots.json leave the manifest. Exit 1 with the reason for
// bad options.

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Catalogue } from '../core/spots.ts';
import { RUN_ID, type SplitLoop, TOURS_BUILD_FIELDS, type ToursBuild, type ToursBuilds, buildKey, liveBuild } from '../core/tours-builds.ts';
import { NAMED_LOOP_FIELDS, type NamedLoop, type ToursNames, lastNamesOf, namedLoopsOf, namesOf } from '../core/tours-names.ts';
import { NAMES_VERSION } from '../core/tours/loop-names.ts';
import { type BuildResult, NAMES_FILE, checkIds } from './tours-build.ts';

const MANIFEST = 'config/tours-builds.json';

/** How many of the newest runs' folders stay in the bucket whatever the manifests name. */
export const KEEP_RUNS = 5;

/** A spot's file as built this run: its manifest entry without the run and key; `retried`: built on its second go. */
export type BuiltFile = { id: string; retried?: true } & Omit<ToursBuild, 'run' | 'key'>;
export interface Failure {
  id: string;
  reason: string;
  /** It failed on its second go too. */
  retried?: true;
}
export interface RunOutcome {
  built: BuiltFile[];
  failed: Failure[];
}

/** A reason as the table and the run page show it: one line, at most 300 characters, nothing that breaks a table cell. */
export function cleanReason(reason: string): string {
  return reason.replace(/\s+/g, ' ').trim().slice(0, 300).replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/`/g, "'") || 'failed';
}

/** A built file: its text and its SHA-256, lowercase hex. */
export interface FileRead {
  text: string;
  sha256: string;
}

/** A built file's feature, as far as the manifest reads it. */
type FileFeature = {
  properties?: { layer?: unknown; mode?: unknown; id?: unknown; base?: unknown; ele?: unknown; top?: { ele?: unknown }; steepestDeg?: unknown; aspects?: unknown; zones?: { dogs?: unknown }[] };
};

/**
 * The file's split loops for scoring (#340), in its order: each split `loop-main`'s steepest, aspects, whether a zone
 * it crosses bans dogs, its base's height (the `base` feature its `base` names) and its top's. Lift loops are left out.
 */
export function splitLoopsOf(features: FileFeature[]): SplitLoop[] {
  const baseEle = new Map(features.filter((f) => f.properties?.layer === 'base').map((f) => [f.properties!.id, f.properties!.ele as number]));
  return features
    .filter((f) => f.properties?.layer === 'loop-main' && f.properties.mode === 'split')
    .map(({ properties: p }) => ({
      steepestDeg: p!.steepestDeg as number,
      aspects: p!.aspects as SplitLoop['aspects'],
      dogBan: (p!.zones ?? []).some((z) => z.dogs === 'banned'),
      startM: baseEle.get(p!.base)!,
      topM: p!.top!.ele as number,
    }));
}

/** A built file's facts, or why it can't be this spot's: its header names the spot and the OSM data's date. */
export function fileFacts(id: string, { text, sha256 }: FileRead): BuiltFile | string {
  let file: { meta?: { spot?: unknown; osmDate?: unknown }; features?: FileFeature[] };
  try {
    file = JSON.parse(text) as typeof file;
  } catch {
    return "the built file isn't JSON";
  }
  if (file.meta?.spot !== id) return "the built file isn't this spot's";
  if (typeof file.meta.osmDate !== 'string') return 'the built file has no OpenStreetMap date';
  const loops = (file.features ?? []).filter((f) => f.properties?.layer === 'loop-main').length;
  return { id, bytes: new TextEncoder().encode(text).length, sha256, osmDate: file.meta.osmDate, loops, split: splitLoopsOf(file.features ?? []) };
}

/**
 * What one planned spot's artifacts say: its result (null: the job never wrote one) and its file (null: none);
 * `retried` when the result is the workflow's second go at the spot (#367).
 */
export function spotOutcome(id: string, result: BuildResult | null, file: FileRead | null): BuiltFile | Failure {
  const outcome = firstOutcome(id, result, file);
  return result?.retried ? { ...outcome, retried: true } : outcome;
}

function firstOutcome(id: string, result: BuildResult | null, file: FileRead | null): BuiltFile | Failure {
  if (!result) return { id, reason: "the build job didn't finish, see the run" };
  if (!result.built.includes(id)) return { id, reason: cleanReason(result.failed.find((f) => f.id === id)?.reason ?? 'failed') };
  if (file === null) return { id, reason: 'the built file is missing' };
  const facts = fileFacts(id, file);
  return typeof facts === 'string' ? { id, reason: facts } : facts;
}

/** A spot as the plan lists it for the build matrix: its id and its tiles' cache key. */
export interface PlannedSpot {
  id: string;
  tiles: string;
}

/**
 * The spots to build once more (#367): of the planned ones, in the plan's order, those whose result says Overpass
 * never answered (`cause: 'overpass'`); no other failure, nor a job that wrote no result.
 */
export function retrySpots(plan: PlannedSpot[], resultOf: (id: string) => BuildResult | null): PlannedSpot[] {
  return plan.filter((s) => resultOf(s.id)?.failed.some((f) => f.id === s.id && f.cause === 'overpass')).map((s) => ({ id: s.id, tiles: s.tiles }));
}

/** The run's outcome, in the order planned. */
export function runOutcome(spots: (BuiltFile | Failure)[]): RunOutcome {
  const out: RunOutcome = { built: [], failed: [] };
  for (const s of spots) {
    if ('reason' in s) out.failed.push(s);
    else out.built.push(s);
  }
  return out;
}

/** The spots whose upload failed count as failed: their previous build stays. */
export function withUploadFailures(outcome: RunOutcome, failedIds: string[]): RunOutcome {
  const bad = new Set(failedIds);
  return {
    built: outcome.built.filter((b) => !bad.has(b.id)),
    failed: [...outcome.failed, ...outcome.built.filter((b) => bad.has(b.id)).map((b) => ({ id: b.id, reason: 'the upload to R2 failed' }))],
  };
}

/** Each built spot's bucket key, the one function that makes it (`buildKey`). */
export const uploadsOf = (run: string, outcome: RunOutcome) => outcome.built.map((b) => ({ id: b.id, key: buildKey(run, b.id) }));

/** The new manifest: the run's builds over the old one, in the catalogue's order; spots no longer in it dropped (`removed`). */
export function nextManifest(old: ToursBuilds, run: string, outcome: RunOutcome, catalogue: string[]): { manifest: ToursBuilds; removed: string[] } {
  const now = new Set(catalogue);
  const removed = Object.keys(old.spots).filter((id) => !now.has(id));
  const built = new Map(outcome.built.map((b) => [b.id, b]));
  const spots: Record<string, ToursBuild> = {};
  for (const id of catalogue) {
    const b = built.get(id);
    const entry: ToursBuild | null = b
      ? { run, key: buildKey(run, id), bytes: b.bytes, sha256: b.sha256, osmDate: b.osmDate, loops: b.loops, ...(b.split && { split: b.split }) }
      : liveBuild(old, id);
    // an old entry keeps what it has: one built before the split summary (#340) gets no `split` key
    if (entry) spots[id] = Object.fromEntries(TOURS_BUILD_FIELDS.filter((f) => entry[f] !== undefined).map((f) => [f, entry[f]])) as unknown as ToursBuild;
  }
  return { manifest: { spots }, removed };
}

/** config/tours-builds.json's text: two-space indents, ending in a new line, its schema named. */
export const manifestText = (m: ToursBuilds) => `${JSON.stringify({ $schema: './tours-builds.schema.json', ...m }, null, 2)}\n`;

/**
 * The new names file (#443), by the manifest's rules: a built spot gets the loops its result gives (`loopsOf`), a
 * failed one keeps the old file's, spots no longer in the catalogue are dropped, in the catalogue's order. Old names
 * made by other rules (another `version`) aren't kept: they'd be carried as if made by these.
 */
export function nextNames(old: ToursNames | null, outcome: RunOutcome, loopsOf: (id: string) => NamedLoop[] | null, catalogue: string[]): ToursNames {
  const kept = old?.version === NAMES_VERSION ? old : null;
  const built = new Set(outcome.built.map((b) => b.id));
  const spots: Record<string, NamedLoop[]> = {};
  for (const id of catalogue) {
    const loops = (built.has(id) ? loopsOf(id) : null) ?? lastNamesOf(kept, id)?.loops ?? null;
    if (loops) spots[id] = loops;
  }
  return { version: NAMES_VERSION, spots };
}

const loopText = (l: NamedLoop) => JSON.stringify(Object.fromEntries(NAMED_LOOP_FIELDS.map((f) => [f, l[f]])));

/** config/tours-names.json's text: as the manifest's, but one loop a line, its fields in order, so the pull request's diff shows each name. */
export function namesText(n: ToursNames): string {
  const spots = Object.entries(n.spots).map(([id, loops]) => `    ${JSON.stringify(id)}: ${loops.length ? `[\n${loops.map((l) => `      ${loopText(l)}`).join(',\n')}\n    ]` : '[]'}`);
  return `{\n  "$schema": "./tours-names.schema.json",\n  "version": ${n.version},\n  "spots": ${spots.length ? `{\n${spots.join(',\n')}\n  }` : '{}'}\n}\n`;
}

const size = (bytes: number) => (bytes < 1_000_000 ? `${Math.round(bytes / 1000)} kB` : `${(bytes / 1_000_000).toFixed(1)} MB`);
const signed = (n: number, text: string) => `${n > 0 ? '+' : '−'}${text}`;
const osmDay = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

/** What changed since the spot's last build: loops and size, or that it's new. */
function changeOf(before: ToursBuild | null, now: BuiltFile): string {
  if (!before) return 'new';
  if (before.sha256 === now.sha256) return 'same file';
  const parts: string[] = [];
  const loops = now.loops - before.loops;
  if (loops) parts.push(signed(loops, `${Math.abs(loops)} loop${Math.abs(loops) === 1 ? '' : 's'}`));
  const bytes = now.bytes - before.bytes;
  if (bytes) parts.push(signed(bytes, size(Math.abs(bytes))));
  return parts.length ? parts.join(', ') : 'same loops and size';
}

/**
 * The pull request's table: one line per spot built or failed, in the catalogue's order, with its loops, size, OSM
 * date and the change since its last build, "(retried)" when it was built on its second go; a failed spot says
 * whether it failed after a retry, and whether its previous build stays or it has no file yet. Then the spots that
 * left the catalogue, and the live builds' total.
 */
export function prTable(old: ToursBuilds, next: ToursBuilds, outcome: RunOutcome, removed: string[], catalogue: string[]): string {
  const rows: string[] = [];
  const failed = new Map(outcome.failed.map((f) => [f.id, f]));
  const built = new Map(outcome.built.map((b) => [b.id, b]));
  for (const id of catalogue) {
    const before = liveBuild(old, id);
    const b = built.get(id);
    const f = failed.get(id);
    const failedText = f?.retried ? '**failed** after a retry' : '**failed**';
    if (b) rows.push(`| \`${id}\` | ${b.loops} | ${size(b.bytes)} | ${osmDay(b.osmDate)} | ${changeOf(before, b)}${b.retried ? ' (retried)' : ''} |`);
    else if (f && before) rows.push(`| \`${id}\` | ${before.loops} | ${size(before.bytes)} | ${osmDay(before.osmDate)} | ${failedText}, the previous build stays: ${f.reason} |`);
    else if (f) rows.push(`| \`${id}\` | – | – | – | ${failedText}, no file yet: ${f.reason} |`);
  }
  const live = Object.values(next.spots);
  const lines = [`**Built:** ${outcome.built.length} of ${outcome.built.length + outcome.failed.length}${outcome.failed.length ? `, **failed:** ${outcome.failed.length}` : ''}`, ''];
  if (rows.length) lines.push('| Spot | Loops | Size | OpenStreetMap data | Since the last build |', '| --- | ---: | ---: | --- | --- |', ...rows, '');
  if (removed.length) lines.push(`**Removed (${removed.length}), no longer in the catalogue:** ${removed.map((id) => `\`${id}\``).join(', ')}`, '');
  lines.push(`**Live once merged and deployed:** ${live.length} spot${live.length === 1 ? '' : 's'}, ${size(live.reduce((n, b) => n + b.bytes, 0))} in all.`);
  return `${lines.join('\n')}\n`;
}

/**
 * A name as text in the pull request's table, as it reads: no HTML (`<`, `>`, `&` as entities), no Markdown (`\`,
 * backticks, `*`, `_`, `[`, `]` and the cell's `|` escaped), and no mention or issue link: a word joiner after `@`
 * and `#`, which GitHub would otherwise turn into a notification or a link from the bot's pull request.
 */
const plain = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[\\`*_[\]|]/g, '\\$&')
    .replace(/[@#]/g, '$&⁠');
const loopKey = (l: NamedLoop) => `${l.mode}\u0000${l.name}`;

/**
 * Which loops came and went per spot since the live builds (#455), from the old and new names files: a loop keeps
 * its name while its line comes back (#443), so a name (with its mode) not there before is a new loop, one no longer
 * there is gone; the rest are the same loops and aren't listed. A failed spot keeps its old names, so lists nothing;
 * a spot new to the catalogue says so with its count; spots that left the catalogue are `prTable`'s. One summary
 * line, then a table folded behind it: one row per loop, a spot's added ones first, then its gone ones, the spot
 * named on its first row only, so each name is its own line in any viewer. Old names made by other rules (another
 * `version`) can't be compared: one line says the names were reset. No old file: nothing to compare, nothing written.
 */
export function loopsChanged(old: ToursNames | null, next: ToursNames, catalogue: string[]): string {
  if (!old) return '';
  if (old.version !== next.version) return `**Loops changed:** names reset, naming rules ${old.version} → ${next.version}: every loop named afresh.\n`;
  const rows: string[] = [];
  let [spots, added, gone] = [0, 0, 0];
  for (const id of catalogue) {
    const after = next.spots[id] ?? [];
    const before = old.spots[id];
    if (!before) {
      if (after.length) {
        spots++;
        added += after.length;
        rows.push(`| \`${id}\` | + | ${after.length} loop${after.length === 1 ? '' : 's'}, new spot | |`);
      }
      continue;
    }
    const was = new Set(before.map(loopKey));
    const now = new Set(after.map(loopKey));
    const changes = [...after.filter((l) => !was.has(loopKey(l))).map((l) => ['+', l] as const), ...before.filter((l) => !now.has(loopKey(l))).map((l) => ['−', l] as const)];
    if (!changes.length) continue;
    spots++;
    const plus = changes.filter(([sign]) => sign === '+').length;
    added += plus;
    gone += changes.length - plus;
    changes.forEach(([sign, l], k) => rows.push(`| ${k ? '' : `\`${id}\``} | ${sign} | ${plain(l.name)} | ${l.mode} |`));
  }
  if (!rows.length) return '**Loops changed:** none, every spot kept its loops.\n';
  const summary = `<b>Loops changed:</b> ${spots} spot${spots === 1 ? '' : 's'}, +${added} −${gone}`;
  return `<details><summary>${summary}</summary>\n\n| Spot | | Loop | Mode |\n| --- | :---: | --- | --- |\n${rows.join('\n')}\n\n</details>\n`;
}

/** Of the run folders the bucket lists (`builds/<run>/`), those to delete: named by no manifest, not among the newest `newest`. */
export function pruneRuns(listed: string[], keep: ToursBuilds[], newest = KEEP_RUNS): string[] {
  // Only folders of this exact shape are ever touched; anything else in the bucket stays.
  const runs = [...new Set(listed.map((p) => /^builds\/([1-9][0-9]*)\/$/.exec(p)?.[1]).filter((r): r is string => r !== undefined))];
  runs.sort((a, b) => (BigInt(b) > BigInt(a) ? 1 : BigInt(b) < BigInt(a) ? -1 : 0));
  const named = new Set(keep.flatMap((m) => Object.values(m.spots).map((b) => b.run)));
  return runs.filter((run, i) => i >= newest && !named.has(run)).map((run) => `builds/${run}/`);
}

type Options =
  | { mode: 'keys' | 'write'; run: string; spots: string[]; artifacts: string; uploadFailed: string | null; body: string | null }
  | { mode: 'retry'; spots: string[]; artifacts: string; plan: string }
  | { mode: 'prune'; listing: string; manifests: string[] };

/** The command line's options, or why they're wrong. */
export function parseArgs(args: string[]): Options | { error: string } {
  const usage =
    'usage: npm run --silent tours-manifest -- --run <id> --spots "<ids>" [--artifacts <folder>] (--keys | [--upload-failed <file>] --body <file>) | --retry --spots "<ids>" [--artifacts <folder>] --plan <file> | --prune <file> --manifest <file> …';
  let run = '';
  let spots: string[] | null = null;
  let artifacts = 'artifacts';
  let uploadFailed: string | null = null;
  let body: string | null = null;
  let keys = false;
  let retry = false;
  let plan: string | null = null;
  let listing: string | null = null;
  const manifests: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const value = () => args[++i] ?? '';
    if (a === '--run') run = value();
    else if (a === '--spots') spots = value().split(/\s+/).filter(Boolean);
    else if (a === '--artifacts') artifacts = value();
    else if (a === '--upload-failed') uploadFailed = value();
    else if (a === '--body') body = value();
    else if (a === '--keys') keys = true;
    else if (a === '--retry') retry = true;
    else if (a === '--plan') plan = value();
    else if (a === '--prune') listing = value();
    else if (a === '--manifest') manifests.push(value());
    else return { error: `unknown option ${a}` };
  }
  if (listing !== null) return listing && manifests.length && manifests.every(Boolean) && !run && !spots && !keys && !body && !retry && plan === null ? { mode: 'prune', listing, manifests } : { error: usage };
  if (retry || plan !== null) {
    if (!retry || !plan || !spots || !artifacts || run || keys || body !== null || uploadFailed !== null || manifests.length) return { error: usage };
    const bad = checkIds(spots);
    return bad ? { error: bad } : { mode: 'retry', spots, artifacts, plan };
  }
  if (!RUN_ID.test(run) || !spots || !artifacts || keys === (body !== null) || body === '' || uploadFailed === '' || manifests.length) return { error: usage };
  const bad = checkIds(spots);
  if (bad) return { error: bad };
  return { mode: keys ? 'keys' : 'write', run, spots, artifacts, uploadFailed, body };
}

const readOrNull = (path: string) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
};

/** A build job's result file, or null when there is none or it doesn't read as one. */
function resultOf(text: string | null): BuildResult | null {
  if (text === null) return null;
  try {
    const r = JSON.parse(text) as BuildResult;
    return Array.isArray(r.built) && Array.isArray(r.failed) ? r : null;
  } catch {
    return null;
  }
}

/** A file's text and hash (Web Crypto, as Node has it too), or null when it isn't there. */
async function readFile(path: string): Promise<FileRead | null> {
  const text = readOrNull(path);
  if (text === null) return null;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return { text, sha256: [...digest].map((b) => b.toString(16).padStart(2, '0')).join('') };
}

/** A names file's text as names, or null when there is none or it doesn't read as one: no old names then. */
function namesOfText(text: string | null): ToursNames | null {
  if (text === null) return null;
  try {
    return namesOf(JSON.parse(text));
  } catch {
    return null;
  }
}

const outFile = (artifacts: string, id: string) => join(artifacts, 'tours-out', `${id}.json`);
const manifestOf = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as ToursBuilds;

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if ('error' in parsed) {
    console.log(parsed.error);
    process.exitCode = 1;
    return;
  }
  if (parsed.mode === 'prune') {
    const listed = readFileSync(parsed.listing, 'utf8').split(/\s+/).filter(Boolean);
    for (const p of pruneRuns(listed, parsed.manifests.map(manifestOf))) console.log(p);
    return;
  }
  const resultFile = (id: string) => resultOf(readOrNull(join(parsed.artifacts, 'tours-result', `${id}.json`)));
  if (parsed.mode === 'retry') {
    // Only the plan's entries for the spots given, so nothing but a checked id reaches the retry's matrix
    const wanted = new Set(parsed.spots);
    const plan = (JSON.parse(readFileSync(parsed.plan, 'utf8')) as PlannedSpot[]).filter((s) => wanted.has(s.id));
    console.log(JSON.stringify(retrySpots(plan, resultFile)));
    return;
  }
  const { run, spots, artifacts } = parsed;
  const each: (BuiltFile | Failure)[] = [];
  for (const id of spots) each.push(spotOutcome(id, resultFile(id), await readFile(outFile(artifacts, id))));
  const built = runOutcome(each);
  if (parsed.mode === 'keys') {
    for (const u of uploadsOf(run, built)) console.log(`${u.id}\t${outFile(artifacts, u.id)}\t${u.key}`);
    return;
  }
  const failedUploads = parsed.uploadFailed === null ? [] : (readOrNull(parsed.uploadFailed) ?? '').split(/\s+/).filter(Boolean);
  const outcome = withUploadFailures(built, failedUploads);
  const catalogue = (JSON.parse(readFileSync('config/spots.json', 'utf8')) as Catalogue).spots.map((s) => s.id);
  const old = manifestOf(MANIFEST);
  const { manifest, removed } = nextManifest(old, run, outcome, catalogue);
  writeFileSync(MANIFEST, manifestText(manifest));
  const loopsOf = (id: string) => namedLoopsOf(resultFile(id)?.names?.[id]);
  const oldNames = namesOfText(readOrNull(NAMES_FILE));
  const names = nextNames(oldNames, outcome, loopsOf, catalogue);
  writeFileSync(NAMES_FILE, namesText(names));
  writeFileSync(parsed.body!, `${prTable(old, manifest, outcome, removed, catalogue)}\n${loopsChanged(oldNames, names, catalogue)}`);
  console.log(JSON.stringify({ built: outcome.built.map((b) => b.id), failed: outcome.failed, removed }));
}

// Run as a command; imported by the tests it only offers its functions.
if (process.argv[1]?.endsWith('/tours-manifest.ts')) await main();
