# 0012. The collector runs on GitHub Actions; the Worker serves

- Status: Accepted
- Date: 2026-11-28
- Amends: [0002](0002-cloudflare-worker.md)

## Context
ADR 0002 put the collector in the Worker's Cron Triggers. On the Workers Free plan a cron invocation gets 10 ms of CPU time. One collector run needs far more: measured on 2026-11-28 with live data for 18 spots (60 past days, three models), parsing the 3.3 MB response takes about 12 ms, turning it into series about 30 ms, and the snowpacks and scores about 130 ms, so about 170 ms in all, 17 times the limit. It grows with every spot.

Options considered:
- **Workers Paid ($5 a month):** keeps ADR 0002 unchanged, but breaks free-only (ADR 0008).
- **Squeeze into 10 ms:** store the snowpack and update it incrementally (against ADR 0005), fetch only new hours, split spots across invocations. Free, but the per-spot work alone is close to the limit, so it would break as the catalogue or the model grows.
- **Only on the owner's Mac:** the menu bar runs the local command. No server, so no phone notifications, dashboard or friends.
- **GitHub Actions:** scheduled workflows are free for a public repository and have no comparable CPU limit; they run the same Node code as `npm run picks`.

## Decision
A scheduled GitHub Actions workflow is the collector. At `0 4,10,16,22 * * *` it fetches the forecasts, computes the shared results for every spot, mode and date with the core, and writes them through the Cloudflare REST API: the latest result to KV, one lean history row per spot to D1 (ADR 0005). It uses an API token that can only write that KV namespace and edit that D1 database, kept as a repository secret, and it never runs for pull requests from forks.

The Worker only serves: `/api/*` and the dashboard behind Cloudflare Access. Per request it reads the shared result and applies the user's personal step (home base, drive limit, later modes, weights and favourites; ADR 0009), which is a cheap reordering. It has no Cron Triggers.

## Consequences
- Still free (ADR 0008 stands); the heavy work has room to grow, and the Worker stays far inside its CPU limit.
- Personal settings are applied after the shared run, so the core gets a separate personal step; the shared run never sees personal data.
- One more moving part and one more secret: the workflow, the scoped token and the account and resource ids. A failed run must fail loudly and must never overwrite the latest result with an empty one.
- GitHub may start scheduled runs a few minutes late, and pauses them in a repository with no activity for 60 days; neither matters for four runs a day in an active project, and a failed or late run shows in the result's timestamp.
- The daily AI digest (ADR 0006) and notifications (ADR 0007) can be sent from the same workflow, through Workers AI's REST API and ntfy, behind the same `notify(user, message)` interface (ADR 0010).
- If powdog outgrows this, moving the collector back into a Worker on the paid plan is a new record; the core doesn't change.
