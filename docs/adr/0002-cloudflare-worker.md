# 0002. One Cloudflare Worker stores and serves

- Status: Accepted
- Date: 2026-11-27
- Changed: 2026-11-29, the collector moved out of the Worker into its own record, [0012](0012-collector-on-github-actions.md), because a free cron run gets 10 ms of CPU and one run needs about 170 ms

## Context
powdog needs a job that runs a few times a day (4 forecast runs, ADR 0003), a small API, a dashboard and a place to keep a little state, all free. A Mac-only script (launchd) would work for one person but not online, on a phone or for friends. Where the job itself runs is [ADR 0012](0012-collector-on-github-actions.md); this record is everything else.

## Decision
One Cloudflare Worker: it receives each collector run and stores it, `fetch()` serves `/api/*`, and the dashboard is served as the Worker's static assets. State lives in KV (latest results, alerts already sent) and D1 (catalogue, history, personal data). Cloudflare Access protects the dashboard and the API, except the signed ingest endpoint (ADR 0012). Pull requests get preview deployments.

## Consequences
- Free tier limits apply (CPU time per invocation, KV writes per day, D1 size); the Worker's work is kept small enough to stay well inside them (ADR 0008).
- The Mac side is only a SwiftBar script reading `/api/latest.json`; no logic runs on the Mac.
- Code that touches Cloudflare is kept at the edges so the core can move (ADR 0010).
