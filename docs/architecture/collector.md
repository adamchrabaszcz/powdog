# `src/collector/`, `src/cli/`

Back to [the architecture](../architecture.md).

## `src/collector/`

The collector (ADR 0012). Web-standard APIs only, so the Worker could run it on Workers Paid; the workflow is `.github/workflows/collect.yml`, started by the Worker.

- `collect()` fetches the forecast, then KNMI's snow depth, which it can go without (#119), then the bottom's temperature at each spot's base point (#236), which it can go without too (the bottom then takes the top's moved down, a problem line says so); `retrying` tries each up to 3 times on a passing fault (#118).
- It reads the snow stations every run (#234, ADR 0017; `config/stations.json`, the scored spots' only), each source alone with its own retry label: OGIMET once per WMO block, one block after the other; ČHMÚ's daily file per station, last month's too on days 1–3; GeoSphere once. A failure is a problem line per source (per station for ČHMÚ), and those heights stay model-only. The usable readings go to scoring (`picks(…, { stations })`) and the run's optional `stations`.
- It scores with the core: from tomorrow in a run at or after `daytime.toHour` local (`firstScoredDate`, #198); the snow per day still from today.
- It builds the lean history rows.
- `send()` signs the run and posts it.

## `src/cli/`

Command-line entry points: `npm run picks` fetches and prints; `npm run collect` is one collector run, a dry run unless `--post`.
