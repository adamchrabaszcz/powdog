// `npm run --silent tours-plan -- --before <sha> | --spots "<ids>"`: which spots the tours workflow builds (#337,
// ADR 0024, decision 8), printed as JSON `{ build: [{ id, tiles }], removed: [id] }` for its matrix (`tiles`: the
// height tiles the spot's area spans, joined by +, the key of their cache). After a push (`--before`, the sha it
// replaced): every spot when anything the files are made from changed (`TOURS_INPUTS`), else the spots the
// catalogue added or changed (any of `SPOT_TOURS_FIELDS`: point, top height, lifts, avalanche region, extra tops)
// and any spot still without its file; by hand (`--spots`): the ids given, none given: every spot.
// A spot has its file when config/tours-builds.json names its build (#353, ADR 0025); the manifest is no input of
// the files, so a change to it alone builds nothing. `removed`: spots the manifest names that are no longer in the
// catalogue. Exit 1 with the reason for a bad id. Reads config/ in the current folder, and git.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import type { Catalogue, Spot } from '../core/spots.ts';
import type { ToursBuilds } from '../core/tours-builds.ts';
import { areaBox, tilesFor } from '../core/tours/grid.ts';
import { DEFAULT_TOURS } from '../core/tours/settings.ts';
import { SPOT_ID, checkIds } from './tours-build.ts';
import { tileName } from './tours-fetch.ts';

export interface ToursPlan {
  /** Spot ids to build, in the catalogue's order. */
  build: string[];
  /** Ids the manifest drops: it names their build, the spot is not in the catalogue. */
  removed: string[];
}

/**
 * What the tours files are made from: a change under any of these rebuilds every spot. The model and its Overpass
 * query (src/core/tours/), the commands that fetch, build and write (src/cli/tours-*), its settings, the dog rules
 * it reads, and the shared core files src/core/tours/ takes values from (a test keeps this list and those imports,
 * and the workflow's push paths, in step). Type-only imports change no file, so they aren't here.
 */
export const TOURS_INPUTS = [
  'src/core/tours/',
  'src/cli/tours-build.ts',
  'src/cli/tours-fetch.ts',
  'config/tours.json',
  'config/dog-rules.json',
  'src/core/avalanche-region.ts',
  'src/core/spot-verify/geo.ts',
  'src/core/spot-verify/overpass.ts',
  'src/core/stations.ts',
];
const MANIFEST = 'config/tours-builds.json';

/**
 * The catalogue fields a spot's tours file is made from (what tours-build.ts passes the model; a test keeps the two
 * in step): a change to any of them rebuilds that spot (#376).
 */
export const SPOT_TOURS_FIELDS = ['lat', 'lon', 'topElevationM', 'lifts', 'avalanche', 'tourTops'] as const satisfies readonly (keyof Spot)[];

const changedOrNew = (before: Spot | undefined, now: Spot) =>
  !before || SPOT_TOURS_FIELDS.some((f) => JSON.stringify(before[f]) !== JSON.stringify(now[f]));

/** The builds whose spot isn't in the catalogue any more: nothing else is left to drop. */
function removedOf(after: Spot[], existing: string[]): string[] {
  const now = new Set(after.map((s) => s.id));
  return existing.filter((id) => !now.has(id));
}

/**
 * What a push to main builds. `changed`: the paths it changed (null: not known, so every spot); `before`: the
 * catalogue before it (null: none, so every spot is new); `existing`: the ids the manifest names a build for, of which those
 * no longer in the catalogue are `removed`.
 */
export function planPush(input: { changed: string[] | null; before: Spot[] | null; after: Spot[]; existing: string[] }): ToursPlan {
  const { changed, before, after, existing } = input;
  const everything = changed === null || changed.some((p) => TOURS_INPUTS.some((a) => (a.endsWith('/') ? p.startsWith(a) : p === a)));
  const was = new Map((before ?? []).map((s) => [s.id, s]));
  // A spot with no file yet is built whatever changed: its first build failed, or the run that would have built it
  // was dropped (GitHub keeps one pending run per concurrency group).
  const has = new Set(existing);
  const build = after.filter((s) => everything || changedOrNew(was.get(s.id), s) || !has.has(s.id)).map((s) => s.id);
  return { build, removed: removedOf(after, existing) };
}

/** What a run by hand builds: the ids given, or every spot when none; an id not in the catalogue is an error. */
export function planManual(ids: string[], after: Spot[], existing: string[]): ToursPlan | { error: string } {
  const bad = checkIds(ids);
  if (bad) return { error: bad };
  const missing = ids.find((id) => !after.some((s) => s.id === id));
  if (missing !== undefined) return { error: `"${missing}" isn't in the catalogue` };
  return { build: ids.length ? after.filter((s) => ids.includes(s.id)).map((s) => s.id) : after.map((s) => s.id), removed: removedOf(after, existing) };
}

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

/** The paths changed since `sha` and the catalogue then; null where git can't say (a sha it doesn't have, none at all). */
function sinceCommit(sha: string): { changed: string[] | null; before: Spot[] | null } {
  try {
    const changed = git('diff', '--name-only', sha, 'HEAD').split('\n').filter(Boolean);
    try {
      return { changed, before: (JSON.parse(git('show', `${sha}:config/spots.json`)) as Catalogue).spots };
    } catch {
      return { changed, before: null };
    }
  } catch {
    return { changed: null, before: null };
  }
}

/** The ids the manifest names a build for (#353): a spot that has its file. */
export const existingIds = (builds: ToursBuilds): string[] => Object.keys(builds.spots).filter((id) => SPOT_ID.test(id));

/** The plan as the workflow reads it: each spot to build with its tiles. */
function output(plan: ToursPlan, catalogue: Spot[]) {
  const build = plan.build.map((id) => {
    const spot = catalogue.find((s) => s.id === id)!;
    return { id, tiles: tilesFor(areaBox(spot.lat, spot.lon, DEFAULT_TOURS.areaKm)).map(tileName).join('+') };
  });
  return { build, removed: plan.removed };
}

function main(): void {
  const args = process.argv.slice(2);
  const after = (JSON.parse(readFileSync('config/spots.json', 'utf8')) as Catalogue).spots;
  const existing = existingIds(JSON.parse(readFileSync(MANIFEST, 'utf8')) as ToursBuilds);
  const sha = args[0] === '--before' ? args[1] : undefined;
  const plan = sha ? planPush({ ...sinceCommit(sha), after, existing }) : args[0] === '--spots' ? planManual((args[1] ?? '').split(/\s+/).filter(Boolean), after, existing) : { error: 'usage: npm run tours-plan -- --before <sha> | --spots "<ids>"' };
  if ('error' in plan) {
    console.log(plan.error);
    process.exitCode = 1;
    return;
  }
  console.log(JSON.stringify(output(plan, after)));
}

// Run as a command; imported by the tests it only offers its functions.
if (process.argv[1]?.endsWith('/tours-plan.ts')) main();
