// The tours builds' manifest, config/tours-builds.json (#353, ADR 0025): per spot, its live tours file, kept in R2
// under `buildKey`. `npm run tours-manifest` writes it in the tours workflow's pull request, and the Worker, which
// bundles it, finds a spot's file by it: merging the manifest and deploying is what makes a build live. One shape
// for both, its JSON Schema (config/tours-builds.schema.json) checked against it in the tests. Outside
// src/core/tours/ on purpose: a change here rebuilds no spot. No I/O.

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
}

/** A build's fields, in their order in the file; the schema names the same (a test checks). */
export const TOURS_BUILD_FIELDS = ['run', 'key', 'bytes', 'sha256', 'osmDate', 'loops'] as const satisfies readonly (keyof ToursBuild)[];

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
