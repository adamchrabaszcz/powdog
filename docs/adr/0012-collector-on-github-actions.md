# 0012. The collector runs on GitHub Actions; the Worker stores and serves

- Status: Accepted
- Date: 2026-11-29

## Context
The collector fetches forecasts and bulletins 4 times a day (ADR 0003) and computes the results the Worker stores and serves (ADR 0002). ADR 0002 first put it in the Worker's Cron Triggers. On the Workers Free plan a cron invocation gets 10 ms of CPU time. One collector run needs far more: measured on 2026-11-28/29 with live data for 18 spots (60 past days, three models), parsing the 3.3 MB response takes 12–19 ms, turning it into series 30–43 ms, and the snowpacks and days 100–120 ms, so about 170 ms in all, 17 times the limit. It grows with every spot and with every planned feature (ensembles, fronts, per-spot bias).

Options considered:
- **Workers Paid ($5 a month per account):** the simplest, one platform, 30 s per cron run; but it breaks free-only (ADR 0008), and a fork would need its own paid plan.
- **Split the run into 10 ms steps** (Queues or Workflows, one spot per step): one spot takes about 7.5 ms warm and up to 20 ms in a fresh isolate, so it would fail regularly, and every feature that adds work per spot would need splitting again.
- **Score on the device** (the Worker only stores the raw forecast): free, but nothing scores until a device opens it, so no notifications, AI digest, history or public page.
- **The owner's own server** (a small VPS): no limits, but someone has to keep it updated, backed up and deployed to, and personal data would sit on a machine that runs other things.
- **GitHub Actions:** scheduled workflows are free for a public repository, have plenty of CPU and memory, and run the same Node code as `npm run picks`.

## Decision
A scheduled GitHub Actions workflow is the collector; the Worker stores, personalises and serves.

- **The workflow** runs at `17 4,10,16,22 * * *` (UTC; ADR 0003's times, off the busy top of the hour), and by hand from the Actions tab. It never runs for pull requests. It fetches the forecasts and bulletins, computes the **shared** results for every spot, mode and date with the core, and sends them in one request to the Worker. It holds **no Cloudflare token** and **no personal data**: its only secret is the signing key.
- **The ingest endpoint** (`POST /api/ingest`) accepts a run only with a valid HMAC-SHA256 signature over the body and a timestamp less than 10 minutes old, rejects an empty or partial run, and then writes it: the latest shared result to KV, one lean history row per spot to D1 (ADR 0005). A leaked key can at worst post fake powdog results; it can't touch anything else in the Cloudflare account.
- **Personal data stays in the Worker and D1** (ADR 0009). After a run is stored, the Worker applies each user's personal step (home base and drive limit now; modes, weights and favourites later) and sends their notifications (ADR 0007). On request it applies the same step for `/api/*` and the dashboard, behind Cloudflare Access. These are cheap: reordering a few hundred scores and waiting on network calls.
- **Out-of-date data is marked, never shown as current.** Every result carries the time of its run. When the latest run is older than 8 hours (one missed run plus margin), the Worker and the menu bar mark the whole result as out of date, and an avalanche level from an old run is shown as not current (`'unknown'`), never as today's. A missed run also notifies the owner.

**Kept portable to Workers Paid**, so this choice costs a few hours to reverse, not a rebuild:
1. The collector is one function, `collect(fetch, now)`, using only web-standard APIs (`fetch`, no `fs`, `process` or `Buffer`); the Node-specific part is a thin wrapper.
2. The ingest endpoint and any future cron call the same `store(results)`: one write path.
3. The collector stays within a Worker's limits even on Actions: under 30 s of CPU and well under 128 MB of memory. A feature that can't (ensembles are the likely one) is split per spot when it's built.

## Consequences
- Still free (ADR 0008 stands), and a fork runs free too. The heavy work has room to grow, and the Worker stays far inside its CPU limit; ingest only verifies, parses a small result and writes.
- Two moving parts and one shared secret: the key lives as a repository secret and a Worker secret, rotated together.
- GitHub may start scheduled runs late, by minutes or more at busy times, and pauses them after 60 days without repository activity. Four runs a day absorb lateness; the pause would fall in the off-season, and both show up as out-of-date data, never as current.
- The workflow's logs are public; they hold only shared spot data.
- On the Free plan one Worker invocation may make 50 outgoing requests, which bounds how many users' notifications one ingest sends; past a few dozen users, notifications move to a queue.
- The AI digest (ADR 0006) is written by the Worker after a run is stored, through the Workers AI binding: waiting on the model costs no CPU.
- **Moving to Workers Paid** (when one platform is worth $5 a month, or runs get throttled): add a `scheduled()` handler that calls `collect()` and `store()`, add the cron to `wrangler.jsonc`, remove the workflow, the ingest endpoint and the key, and set a $0 spending limit over the included usage. That is a new record superseding this one; the core, storage and data don't change.
