# 0013. The Worker's cron starts the collector

- Status: Accepted
- Date: 2026-12-01

## Context
ADR 0012 runs the collector as a GitHub Actions workflow on its own schedule (`17 4,10,16,22 * * *`). Since it was merged on 30 Nov, GitHub hasn't started a single scheduled run: none at 22:17, 04:17 or 10:17 UTC, and turning the workflow off and on again didn't help. Only runs started by hand exist. Without runs the picks go stale and no snowfall heads-up can fire. GitHub gives no guarantee for scheduled runs, and pauses them after 60 days without repository activity.

The Worker already has an hourly cron (the missed-run watch, ADR 0012), and the workflow can be started through GitHub's API (`workflow_dispatch`).

Options considered:
- **Keep GitHub's schedule and wait:** nothing to build, but nothing tells us when, or whether, it starts.
- **Both GitHub's schedule and the Worker:** two runs whenever both fire; harmless (the ingest keeps only a newer run) but twice the API calls, and the confusion of two schedulers.
- **The Worker only:** one scheduler we control and can test, and no 60-day pause.

## Decision
The Worker's hourly cron is the only scheduler. At 04, 10, 16 and 22 UTC (cron minute 7, the hours in core `collect-schedule.ts`) it asks GitHub to run `collect.yml` on `main` (`POST /repos/{repo}/actions/workflows/collect.yml/dispatches`). The workflow has no `schedule:` any more; it runs by dispatch only, from the Worker or by hand. The run posts to `/api/ingest` as before.

- **The token:** a fine-grained GitHub token for this repository only, with *Actions: read and write* and nothing else, kept as the Worker secret `GITHUB_DISPATCH_TOKEN`. At worst a leak lets someone start or cancel workflow runs; it can't read secrets, change code or push. The repository is the var `COLLECT_REPO` in `wrangler.jsonc`, so a fork points it at itself.
- **A failed start** (no token, a revoked or expired one, GitHub down) is logged and never stops the watch in the same cron. The missed-run watch alerts the owner after 8 h without a run, as before.

ADR 0012 stands apart from its schedule: the collector still runs on GitHub Actions and posts signed runs.

## Consequences
- Runs start within a minute of the cron, at minute 7 plus the time GitHub takes to start a job, instead of whenever GitHub fires a schedule. Open-Meteo's runs are fresh by then (ADR 0003).
- Free: no new cron trigger, 4 GitHub API calls a day, one outgoing request in 4 of the 24 cron runs.
- One more secret to keep: the token expires (fine-grained tokens take an expiry date). When it does, runs stop, and the missed-run alert says to check the token. Renew it before it expires and put the new one in with `npx wrangler secret put GITHUB_DISPATCH_TOKEN` (README).
- GitHub's 60-day pause doesn't apply: it only pauses scheduled workflows.
- Moving to Workers Paid (ADR 0012) gets simpler: the same cron hours call `collect()` and `store()` instead of GitHub.
