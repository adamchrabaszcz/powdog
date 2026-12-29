// `npm run tours-build -- --spot <id> [--spot <id> …] | --all [--out .cache/tours-out] [--cache .cache/tours] [--result <file>] [--retried]`:
// each requested spot's tours file (#337, ADR 0024): its inputs fetched (`tours-fetch.ts`), the file built
// (`buildToursFile`), checked (`validateToursFile`) and written as `<out>/<id>.json`, compact, to a temporary name
// first and then renamed, so a half-written file never stays. Only a valid file is written: any failure for a spot
// (Overpass down, a missing tile, the model throwing, a file that doesn't pass) leaves that spot's previous file as
// it is and is recorded. `--result` writes { built, failed: [{ id, reason, cause? }], removed } as JSON, `cause:
// 'overpass'` when Overpass never answered (`OverpassUnavailable`: the workflow builds those spots once more, #367),
// and `retried: true` with `--retried` (that once more); with `--all`, a file for a spot no longer in the catalogue is
// deleted (`removed`). Exit code 1 only when every requested spot failed.
// The out folder is scratch, git-ignored by default: the tours workflow uploads the files to R2 and its pull request
// holds only the manifest (#353, ADR 0025). Reads config/ in the current folder.

import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import type { DogRules } from '../core/spot-verify/dogs.ts';
import type { Catalogue, Spot } from '../core/spots.ts';
import { DEFAULT_TOURS, type ToursSettings } from '../core/tours/settings.ts';
import { buildToursFile } from '../core/tours/tours-file.ts';
import { validateToursFile } from '../core/tours/validate.ts';
import { type FetchEnv, OverpassUnavailable, fetchToursInputs } from './tours-fetch.ts';

/** A spot's id is its file's name: lowercase words joined by single hyphens, nothing that reaches out of the folder. */
export const SPOT_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export interface BuildResult {
  built: string[];
  /** `cause: 'overpass'`: Overpass didn't answer in its tries, the one failure the workflow tries again (#367). */
  failed: { id: string; reason: string; cause?: 'overpass' }[];
  removed: string[];
  /** The build was the workflow's second go at these spots (`--retried`). */
  retried?: true;
}

export interface BuildRequest {
  /** The spots to build, or 'all' of the catalogue. */
  spots: string[] | 'all';
  /** Where the files go, e.g. .cache/tours-out. */
  out: string;
}

export interface BuildDeps {
  catalogue: Spot[];
  dogRules: DogRules;
  env: FetchEnv;
  now: () => Date;
  settings?: ToursSettings;
  log?: (line: string) => void;
}

/** The ids as given, or why one can't be a file name. */
export function checkIds(ids: string[]): string | null {
  const bad = ids.find((id) => !SPOT_ID.test(id));
  return bad === undefined ? null : `"${bad}" isn't a spot id (lowercase words joined by hyphens)`;
}

const utc = (d: Date) => `${d.toISOString().slice(0, 19)}Z`;
const reasonOf = (e: unknown) => (e instanceof Error ? e.message : 'failed');

/** The first few of a file's problems, for the record. */
function problemsText(problems: string[]): string {
  const shown = problems.slice(0, 3).join('; ');
  return `the file didn't pass its check (${problems.length} problems: ${shown}${problems.length > 3 ? '; …' : ''})`;
}

/** One spot's file written; throws with the reason, leaving any previous file as it was. */
async function buildSpot(spot: Spot, out: string, deps: BuildDeps): Promise<void> {
  const settings = deps.settings ?? DEFAULT_TOURS;
  const fetched = await fetchToursInputs(spot, deps.env, settings.areaKm);
  const file = buildToursFile(
    {
      spot: { id: spot.id, lat: spot.lat, lon: spot.lon, topElevationM: spot.topElevationM, lifts: spot.lifts, ...(spot.tourTops && { tourTops: spot.tourTops }), avalanche: spot.avalanche },
      ...fetched,
      built: utc(deps.now()),
      dogRules: deps.dogRules,
    },
    settings,
  );
  const problems = validateToursFile(file);
  if (problems.length) throw new Error(problemsText(problems));
  mkdirSync(out, { recursive: true });
  const path = join(out, `${spot.id}.json`);
  writeFileSync(`${path}.tmp`, JSON.stringify(file));
  renameSync(`${path}.tmp`, path);
}

/** Files in the folder for spots that are no longer in the catalogue, deleted; their ids. */
function removeStale(out: string, catalogue: Spot[]): string[] {
  let names: string[];
  try {
    names = readdirSync(out);
  } catch {
    return [];
  }
  const ids = new Set(catalogue.map((s) => s.id));
  const stale = names.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -'.json'.length)).filter((id) => !ids.has(id));
  for (const id of stale) rmSync(join(out, `${id}.json`), { force: true });
  return stale;
}

/** Builds the requested spots one after the other (Overpass is shared: no parallel queries from here). Throws on a bad id. */
export async function buildTours(request: BuildRequest, deps: BuildDeps): Promise<BuildResult> {
  const log = deps.log ?? (() => {});
  const wanted = request.spots === 'all' ? deps.catalogue.map((s) => s.id) : request.spots;
  const bad = checkIds(wanted);
  if (bad) throw new Error(bad);
  const result: BuildResult = { built: [], failed: [], removed: [] };
  for (const id of wanted) {
    const spot = deps.catalogue.find((s) => s.id === id);
    if (!spot) {
      result.failed.push({ id, reason: 'not in the catalogue' });
      continue;
    }
    try {
      await buildSpot(spot, request.out, deps);
      result.built.push(id);
      log(`${id}: built`);
    } catch (e) {
      result.failed.push({ id, reason: reasonOf(e), ...(e instanceof OverpassUnavailable && { cause: 'overpass' as const }) });
      log(`${id}: failed, ${reasonOf(e)}`);
    }
  }
  if (request.spots === 'all') result.removed = removeStale(request.out, deps.catalogue);
  return result;
}

/** Exit code 1 when every requested spot failed, else 0. */
export const exitCodeOf = (result: BuildResult): number => (result.built.length === 0 && result.failed.length > 0 ? 1 : 0);

/** The command line's options, or why they're wrong. */
export function parseArgs(args: string[]): { spots: string[] | 'all'; out: string; cache: string; result: string | null; retried: boolean } | { error: string } {
  const spots: string[] = [];
  let all = false;
  let out = '.cache/tours-out';
  let cache = '.cache/tours';
  let result: string | null = null;
  let retried = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const value = () => args[++i];
    if (a === '--all') all = true;
    else if (a === '--spot') spots.push(value() ?? '');
    else if (a === '--out') out = value() ?? '';
    else if (a === '--cache') cache = value() ?? '';
    else if (a === '--result') result = value() ?? '';
    else if (a === '--retried') retried = true;
    else return { error: `unknown option ${a}` };
  }
  const usage = 'usage: npm run tours-build -- --spot <id> [--spot <id> …] | --all [--out <folder>] [--cache <folder>] [--result <file>] [--retried]';
  if (all === spots.length > 0) return { error: usage };
  if (!out || !cache || result === '') return { error: usage };
  const bad = checkIds(spots);
  if (bad) return { error: bad };
  return { spots: all ? 'all' : spots, out, cache, result, retried };
}

async function main(): Promise<void> {
  const parsed = parseArgs(process.argv.slice(2));
  if ('error' in parsed) {
    console.log(parsed.error);
    process.exitCode = 1;
    return;
  }
  const catalogue = (JSON.parse(readFileSync('config/spots.json', 'utf8')) as Catalogue).spots;
  const dogRules = JSON.parse(readFileSync('config/dog-rules.json', 'utf8')) as DogRules;
  const env: FetchEnv = { fetch, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), inflate: inflateSync, cacheDir: parsed.cache };
  const result = await buildTours({ spots: parsed.spots, out: parsed.out }, { catalogue, dogRules, env, now: () => new Date(), log: console.log });
  if (parsed.result) writeFileSync(parsed.result, `${JSON.stringify(parsed.retried ? { ...result, retried: true } : result)}\n`);
  console.log(`built ${result.built.length}, failed ${result.failed.length}, removed ${result.removed.length}`);
  process.exitCode = exitCodeOf(result);
}

// Run as a command; imported by the tests it only offers its functions.
if (process.argv[1]?.endsWith('/tours-build.ts')) await main();
