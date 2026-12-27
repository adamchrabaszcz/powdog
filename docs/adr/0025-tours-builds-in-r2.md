# 0025. Tours: builds kept in R2, a readable manifest reviewed

- Status: Accepted
- Date: 2026-12-27

## Context
ADR 0024 builds one tours file per spot in a GitHub Action and serves them static: the files were committed by the tours bot's pull request (#352: 22 files, about 20 MB of one-line JSON) and served as Worker assets from `docs/app/tours/`. That causes three problems (#353):

- **History grows for good:** each full rebuild adds about 20 MB raw, or 2–3 MB compressed, to git history, which is never rewritten. Several rebuilds are coming soon (#348, #349, the lift fix, Szrenica).
- **Reviewing them is pointless:** a minified JSON diff says nothing to a person, and the automatic Claude review ran out of turns on #352 (35 of 30), so its check went red.
- **Live only after a deploy:** the files are assets, so they appear only once the Worker is deployed.

Nothing reads the files yet (the spot page, #338, isn't built), so this is the cheapest moment to move them. Rejected: Workers KV (free writes 1,000 a day, reads 100,000 a day); GitHub Releases (public on a public repository, while tours are for signed-in users only); a separate data repository (only moves the growth); Git LFS (1 GB of free bandwidth a month).

## Decision
- **Builds go to Cloudflare R2, not git:** the tours workflow uploads each build that passed `validateToursFile` under its own key, `builds/<run id>/<spot id>.json`, to the bucket `powdog-tours`. It uses R2's S3 API with the runner's preinstalled AWS CLI and a key that can only read and write that bucket (an R2 API token with Object Read & Write, scoped to it), in three Actions secrets: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. A spot whose upload fails counts as failed. One function (`buildKey`, `src/core/tours-builds.ts`) makes the key for the workflow and the manifest.
- **The bot's pull request holds only a manifest:** `config/tours-builds.json` (and its JSON Schema) names each spot's live build: its run, key, size, SHA-256, OSM date and loop count. It's written by a tested command, `npm run tours-manifest`, not by shell. The pull request's description is a table with one line per spot built or failed: loops, size, OSM date and the change since the last build (loops added or removed, size). A failed spot is listed plainly: "no file yet" when it never had one, else "previous build stays". Spots that left the catalogue drop out of the manifest and are listed. The manifest is no input of the files: a change to it rebuilds nothing, and a spot it names no build for is built on the next run.
- **The manifest is bundled into the Worker,** as `config/spots.json` is: **merging it and deploying is what makes a build live**, so the owner's gate stays.
- **The Worker serves from R2:** `GET /app/tours/<id>.json` looks up the spot's build in the manifest and reads its key through the R2 binding `TOURS`, after the same sign-in check; a spot without a build, or whose build is missing from the bucket (logged), is the same 404 "no tours file for this spot yet", and a Worker without the binding answers 503. `docs/app/tours/` and its `run_worker_first` rule go: with no served file at that path, every request for it reaches the Worker.
- **No code review on the tours bot's pull requests** (`powdog-spot-bot[bot]` on a `chore/tours-*` branch): they hold only generated data and a table. The tests, the format check and GitGuardian still run.
- **Old builds are cleaned up:** after each run the workflow deletes the run folders under `builds/` that neither main's manifest (live) nor the new one names, past the newest five runs.

## Consequences
- Free: R2's free tier is 10 GB stored, 1 million writes (class A) and 10 million reads (class B) a month, with no egress fees. A full build is about 20 MB and 23 writes; with the newest five runs and the live builds kept the bucket stays well under 200 MB. No paid plan and no new scheduled run; the R2 reads replace the asset reads.
- Git history grows by a few kB a rebuild, and the owner reviews a table, not minified JSON.
- The owner makes the bucket and the bucket-scoped key once, and adds the three secrets (README); a deploy with the binding fails until the bucket exists.
- An unmerged tours pull request leaves its builds in the bucket until five newer runs pass; the live builds are never deleted while main's manifest names them.
- Two tours pull requests open at once both change the manifest: the second needs merging main into it, or closing.
