# Architecture decision records

One file per decision that is costly to reverse, or that people will ask "why?" about. `docs/architecture.md` says what the code does; these say why.

- **Name:** `NNNN-decision-title.md`, numbered in order; numbers are never reused.
- **Never deleted.** How a record changes depends on whether its decision is built yet:
  - **Not built yet, or no built code has to change because of the edit:** edit the record in place and add a line under its date, `Changed: YYYY-MM-DD, what and why`. Git keeps the earlier wording.
  - **Built code would have to change:** a new record, and the old one's status becomes `Superseded by NNNN`.
  - **A part likely to change** (a runner, a provider) gets its own record, so changing it later supersedes only that record.
- **Short:** a page at most, written in the pull request that makes the decision.

## Template

```markdown
# NNNN. Decision title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD
- Changed: YYYY-MM-DD, what and why (only when no built code has to change; one line per change)

## Context
What forces the decision: the problem, the constraints, the options considered.

## Decision
What we do, in one or two sentences, then any detail.

## Consequences
What becomes easier, what becomes harder, what we now have to keep doing.
```

## Records

- [0001. Record architecture decisions](0001-record-architecture-decisions.md)
- [0002. One Cloudflare Worker stores and serves](0002-cloudflare-worker.md)
- [0003. Open-Meteo as the weather source](0003-open-meteo.md)
- [0004. Avalanche danger from the EAWS feed](0004-eaws-avalanche-feed.md)
- [0005. Rebuild the snowpack each run; keep every forecast in D1](0005-snowpack-and-history.md)
- [0006. Workers AI writes the digest from computed numbers only](0006-ai-explains-computed-numbers.md)
- [0007. Notifications through ntfy, with signed action links](0007-ntfy-notifications.md)
- [0008. Free only](0008-free-only.md)
- [0009. Ready for more users from day one](0009-multi-user-ready.md)
- [0010. Portability and growth](0010-portability-and-growth.md)
- [0011. Modular code that follows SOLID](0011-modular-solid-code.md)
- [0012. The collector runs on GitHub Actions; the Worker stores and serves](0012-collector-on-github-actions.md)
- [0013. The Worker's cron starts the collector](0013-worker-starts-the-collector.md)
- [0014. We split rain and snow at the spot's height](0014-our-rain-snow-split.md)
- [0015. Settings per user: stored as changes, saved by one small script](0015-settings-per-user.md)
- [0016. Snow at the base: from the top's weather, shown as approximate](0016-snow-at-the-base.md)
- [0017. Measured snow depth: stations anchor our snowpack where they stand for a spot](0017-measured-snow-depth.md)
- [0018. What's open: lifts and routes by name, from LiftRadar](0018-liftradar-lift-status.md)
- [0019. A public landing page at /, the app at /app](0019-public-landing-page.md)
- [0020. Who may sign in: ask for access, the admin accepts](0020-who-may-sign-in.md)
- [0021. Spot requests: an issue form, checked by a bot](0021-spot-requests-checked-by-a-bot.md)
- [0022. Spot requests: fields verified by code, pull requests by a GitHub App](0022-spot-requests-verified-by-code.md)
- [0023. Spot suggestions from the app, filed by a GitHub App](0023-spot-suggestions-from-the-app.md)
- [0024. Tours: modelled loops per spot, on a MapLibre map](0024-tours-modelled-loops.md)
- [0025. Tours: builds kept in R2, a readable manifest reviewed](0025-tours-builds-in-r2.md)
- [0026. Tours: feedback on loops, ridden and problems](0026-feedback-on-tours-loops.md)
