# `src/collector/`, `src/cli/`

Back to [the architecture](../architecture.md).

## `src/collector/`

The collector (ADR 0012). Web-standard APIs only, so the Worker could run it on Workers Paid; the workflow is `.github/workflows/collect.yml`, started by the Worker.

- `collect()` fetches the forecast, then KNMI's snow depth, which it can go without (#119); `retrying` tries each up to 3 times on a passing fault (#118).
- It scores with the core: from tomorrow in a run at or after `daytime.toHour` local (`firstScoredDate`, #198); the snow per day still from today.
- It builds the lean history rows.
- `send()` signs the run and posts it.

## `src/cli/`

Command-line entry points: `npm run picks` fetches and prints; `npm run collect` is one collector run, a dry run unless `--post`.
