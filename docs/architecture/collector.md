# `src/collector/`, `src/cli/`

Back to [the architecture](../architecture.md).

## `src/collector/`

The collector (ADR 0012). Web-standard APIs only, so the Worker could run it on Workers Paid; the workflow is `.github/workflows/collect.yml`, started by the Worker.

- `collect()` fetches the forecast, then KNMI's snow depth, which it can go without (#119), then the bottom's temperature at each spot's base point (#236), which it can go without too (the bottom then takes the top's moved down, a problem line says so); `retrying` tries each up to 3 times on a passing fault (#118).
- It reads the snow stations every run (#234, ADR 0017; `config/stations.json`, the scored spots' only), each source alone with its own retry label: OGIMET once per WMO block, one block after the other; ČHMÚ's daily file per station, last month's too on days 1–3; GeoSphere once. A failure is a problem line per source (per station for ČHMÚ), and those heights stay model-only. The usable readings go to scoring (`picks(…, { stations })`) and the run's optional `stations`.
- It reads what's open every run (#252, ADR 0018, `readLiftStatus`): LiftRadar's index, then each spot with a `liftradar` id's own file and details, retried under the label "LiftRadar", as `LIFTRADAR_USER_AGENT`. The index failing, a resort missing from it or a failed file is a problem line and those spots have no status; a resort with no report is skipped quietly. The statuses go to scoring (`picks(…, { liftStatus })`), which keeps the current ones, and the run's optional `liftStatus`.
- It scores with the core: from tomorrow in a run at or after `daytime.toHour` local (`firstScoredDate`, #198); the snow per day still from today.
- It builds the lean history rows.
- `send()` signs the run and posts it.

## `src/cli/`

Command-line entry points: `npm run picks` fetches and prints; `npm run collect` is one collector run, a dry run unless `--post`, printing each resort's open status (`statusLine`) and the mapped resorts with no top lift known.

- `spot-check.ts` (#272, ADR 0021): `npm run spot-check -- <file.json>` checks one proposed spot entry, its shape against `config/spots.schema.json` (ajv), the EAWS micro-region at its point (`regionAt` over the region files in `eaws-regions/public/micro-regions`, where the workflow puts them at its pinned commit, or `--regions <dir>`; today's UTC date; without the files, "not checked"), then `checkNewSpot` against `config/spots.json`, and prints a markdown report ending `Result: ok | duplicate | invalid`; exit code 0, 2 or 1. The spot request bot runs it.
- `spot-point.ts` (#272): `npm run spot-point -- <issue.json>` prints the point the request's Coordinates section gives (`pointFrom`), `{"lat":…,"lon":…}` or `{"point":null}`; the workflow writes it to `/tmp/point.json` before the bot runs. `spot-request.test.ts` checks the form's fields and the workflow's pins, model, triggers (the owner's `/spot` comment too, never `/spot accept`), tools, the checking comment, the verify step and when it's ready for a pull request, and that comment text reaches scripts only through `env:`; and spot-accept.yml's triggers (the owner only), its App token's pin and permissions, its order and its stops, and claude-review.yml's `allowed_bots`.
- `spot-result.ts` (#289): `npm run spot-result -- <new label> [comma-separated current labels]` prints `resultActions` as JSON (`remove`, `add`, `close`, `reopenNote`), exit 1 for a label that isn't a result label; the workflow's post step follows it.
- `spot-verify.ts` (#273, ADR 0022): `npm run spot-verify -- <entry.json> [--regions <dir>] [--out <file>] [--sources <file>]` fetches each source for one entry (the EAWS bulletin, ICON-D2 at the point, LiftRadar's resort, one Overpass query tried again once when busy, Open-Meteo's elevations), as `powdog spot bot`, sets the fields it sources (`applyFindings`), writes the entry back and prints or writes its entry block and source table; a failing source leaves its fields in `verify` with the reason. `--calibrate` runs every catalogue spot as if new and prints each field's agreement, each spot's values and the dog rules the catalogue supports.
- `spot-add.ts` (#273): `npm run spot-add -- <comment-body-file>` reads the entry from the bot's result comment (`entryFromComment`), checks it with the schema and `checkNewSpot` against `config/spots.json` in the current folder (no problem, no duplicate), writes it there (`addSpot`, `formatSpots`) and ICON-D2's gap in `config/models.json` when the comment says so, and prints its id; exit 1 with the reason. spot-accept.yml runs it; `spot-add.test.ts` runs it in a folder of its own, and checks the formatters byte for byte on the real files.
- `spot-files.ts` is what the three share: `readRegions` (the EAWS region files) and `schemaErrors` (one entry against the schema).
