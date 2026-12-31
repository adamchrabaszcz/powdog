// The tours builds' manifest, config/tours-builds.json (#353, ADR 0025): per spot, its live tours file, kept in R2
// under `buildKey`. `npm run tours-manifest` writes it in the tours workflow's pull request, and the Worker, which
// bundles it, finds a spot's file by it: merging the manifest and deploying is what makes a build live. One shape
// for both, its JSON Schema (config/tours-builds.schema.json) checked against it in the tests. Outside
// src/core/tours/ on purpose: a change here rebuilds no spot. No I/O.

import type { Side as Aspect } from './spot-verify/geo.ts';

/**
 * One split loop of a build, as scoring reads it (#340): the file's own facts, so the shared run scores a spot by its
 * modelled loops without reading the file from R2. Lift loops aren't summarised.
 */
export interface SplitLoop {
  /** The steepest terrain under its descent, held over 60 m, degrees (`steepestDeg` on the file's `loop-main`). */
  steepestDeg: number;
  /** The sides its descent faces (`aspects`). */
  aspects: Aspect[];
  /** Any of the park zones it crosses bans dogs. */
  dogBan: boolean;
  /** Its base's height, m a.s.l.: where the skinning starts. */
  startM: number;
  /** Its top's height, m a.s.l.: where the descent starts. */
  topM: number;
}

/** One spot's live build. */
export interface ToursBuild {
  /** The tours workflow's run that built it: GitHub's run id, digits. */
  run: string;
  /** Its key in the bucket, `buildKey(run, spot)`. */
  key: string;
  /** The file's size, bytes. */
  bytes: number;
  /** The file's SHA-256, lowercase hex. */
  sha256: string;
  /** The OpenStreetMap data's date, from the file's header, UTC ISO. */
  osmDate: string;
  /** How many loops the file holds: its `loop-main` lines. */
  loops: number;
  /**
   * Its split loops' facts for scoring (#340), one per split `loop-main`, in the file's order. Optional: a build
   * written before it has none until the spot is built again, and scores as a spot without tours.
   */
  split?: SplitLoop[];
}

/** A build's fields, in their order in the file; the schema names the same (a test checks). */
export const TOURS_BUILD_FIELDS = ['run', 'key', 'bytes', 'sha256', 'osmDate', 'loops', 'split'] as const satisfies readonly (keyof ToursBuild)[];
/** The fields every build has; the schema requires these. */
export const TOURS_BUILD_REQUIRED = TOURS_BUILD_FIELDS.filter((f) => f !== 'split');

export interface ToursBuilds {
  /** Per catalogue spot id, its live build; a spot without one has no file yet. */
  spots: Record<string, ToursBuild>;
}

/** A run's id as GitHub gives it, and the only thing that may stand between `builds/` and a spot's file. */
export const RUN_ID = /^[1-9][0-9]*$/;

/** Where a spot's build is kept in the bucket: the workflow uploads to it, the Worker reads it from the manifest. */
export const buildKey = (run: string, spot: string) => `builds/${run}/${spot}.json`;

/** A spot's live build in the manifest, or null: only the manifest's own entries, never an inherited name. */
export const liveBuild = (builds: ToursBuilds, spot: string): ToursBuild | null => (Object.hasOwn(builds.spots, spot) ? builds.spots[spot]! : null);

/**
 * Each spot's split loops for scoring (#340), from the manifest: only the builds that carry a summary, so a spot
 * without one scores as before. The collector and `npm run picks` read it from config/tours-builds.json.
 */
export const splitTours = (builds: ToursBuilds): Record<string, SplitLoop[]> =>
  Object.fromEntries(Object.entries(builds.spots).flatMap(([id, b]) => (b.split ? [[id, b.split]] : [])));
