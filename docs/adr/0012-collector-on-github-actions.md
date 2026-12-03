# 0012. The collector runs on GitHub Actions; the Worker stores and serves

- Status: Accepted; its schedule is superseded by [0013](0013-worker-starts-the-collector.md)
- Date: 2026-11-29
- Changed: 2026-12-02, the collector tries each Open-Meteo request up to 3 times, 30 s apart, on a failed connection, a 5xx or a 429, logging each failed try (#118). Two of four runs on 2 Dec failed on one connection timeout from the runner; at worst (both requests failing every try: 3 × 10 s connection timeouts and 2 × 30 s waits each) a run takes about 3 minutes longer, inside the job's 10-minute limit
- Changed: 2026-12-03, a failed collect job is tried again by a second job on a fresh runner, after logging the runner's DNS answers and an IPv4 and an IPv6 connection to Open-Meteo (#123). Every failed run from 2 to 3 Dec was on a runner in a western US region that couldn't reach Open-Meteo at all, so #118's retries on the same runner couldn't help; a re-run on a new runner worked. A free runner's region can't be picked. The run is red only when both jobs fail; a failing run then takes up to about 20 minutes. If fresh runners keep failing, the fallback is a self-hosted runner (ADR 0003)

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
- **The ingest endpoint** (`POST /api/ingest`) sits **outside Cloudflare Access**: its signature is its only gate. It accepts a run only with a valid HMAC-SHA256 signature over `timestamp + "." + body`, checked with `crypto.subtle.verify` (constant time), and a signed timestamp less than 10 minutes old, rejects an empty or partial run, and stores a run only if its run time is newer than the latest stored one, so a replay or a duplicate changes nothing: no rows, no notifications. Then it writes the latest shared result to KV and one lean history row per spot to D1 (ADR 0005). A leaked key can't touch anything else in the Cloudflare account, but it could push fake results, including falsely low avalanche levels, to people's phones, so the key is rotated at the first suspicion, in GitHub and the Worker together.
- **Personal data stays in the Worker and D1** (ADR 0009). After a run is stored, the Worker applies each user's personal step (home base and drive limit now; modes, weights and favourites later) and sends their notifications (ADR 0007). On request it applies the same step for the rest of `/api/*` and the dashboard, behind Cloudflare Access. Measured on 2026-11-29: the shared result is 108 scores in 47 KB, reading it takes 0.1 ms and one user's personal step microseconds; KV, D1, ntfy and the AI are waiting, not CPU. So one ingest needs about 1 ms of its 10 ms. If a later measurement passes 5 ms, the personal step and notifications move to their own request or a queue, one per user.
- **Out-of-date data is marked, never shown as current, and never hidden.**
  - **An expired bulletin**, even in a fresh run: the collector checks each bulletin's validity (ADR 0004). An expired one is scored as `'unknown'`, and its last level is shown with its date, marked expired ("level 2, bulletin of 28 Nov, expired"). A bulletin can also expire between runs (EAWS bulletins change at 17:00 local, between two runs), so the shared result keeps each bulletin's valid-until time, and the Worker and the menu bar compare it with now when they show it: past it, the level is shown as expired the same way. Scores stay as computed; the 8-hour rule below covers them.
  - **A run older than 8 hours** (one missed run plus margin): the Worker can't re-score without fresh weather, so it flags the whole result. The dashboard and the menu bar say how old it is, no pick is highlighted as the best, no notifications are sent from it, and avalanche lines keep their level and bulletin date, marked not current.
  - **A run that never comes:** a Worker cron every hour (one of the free plan's five) compares the latest run's time with now and sends the owner one ntfy alert per outage when it's older than 8 hours. GitHub also emails the owner before pausing a schedule; re-enabling it is one click in the Actions tab (README).

**Kept portable to Workers Paid**, so this choice costs a few hours to reverse, not a rebuild:
1. The collector is one function, `collect(fetch, now)`, using only web-standard APIs (`fetch`, no `fs`, `process` or `Buffer`); the Node-specific part is a thin wrapper.
2. The ingest endpoint and any future cron call the same `store(results)`: one write path.
3. The collector stays within a Worker's limits even on Actions: under 30 s of CPU and well under 128 MB of memory. A feature that can't (ensembles are the likely one) is split per spot when it's built.

## Consequences
- Still free (ADR 0008 stands), and a fork runs free too. The heavy work has room to grow, and the Worker stays far inside its CPU limit; ingest only verifies, parses a small result and writes.
- Two moving parts and one shared secret: the key lives as a repository secret and a Worker secret, rotated together. The Worker gets one small cron, only to watch for missed runs.
- GitHub may start scheduled runs late, by minutes or more at busy times, and pauses them after 60 days without repository activity. Four runs a day absorb lateness; the pause would fall in the off-season, and the missed-run alert and GitHub's email say when it happened.
- The workflow's logs are public; they hold only shared spot data.
- On the Free plan one Worker invocation may make 50 outgoing requests, which bounds how many users' notifications one ingest sends; past a few dozen users, notifications move to a queue.
- The AI digest (ADR 0006) is written by the Worker after a run is stored, through the Workers AI binding: waiting on the model costs no CPU.
- **Moving to Workers Paid** (when one platform is worth $5 a month, or runs get throttled): have the Worker's `scheduled()` handler call `collect()` and `store()` 4 times a day, remove the workflow, the ingest endpoint and the key, and set a $0 spending limit over the included usage. That is a new record superseding this one; the core, storage and data don't change.
