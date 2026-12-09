# powdog: agent instructions

Powder radar for lift, splitboard and dog tours: where and when the best snow is, from free forecasts and avalanche bulletins, in the macOS menu bar, a web dashboard and phone notifications. TypeScript on Cloudflare Workers (Wrangler, D1, KV, Workers AI), Node 24 for tooling.

This file is the rulebook for coding agents. The details are in `CONTRIBUTING.md`, the decisions in `docs/adr/`, the structure in `docs/architecture.md`; link to those instead of copying them here.

## Guardrails

1. Never commit or push directly to `main`. Branch and open a pull request.
2. An agent never merges a pull request. Merging is a human action.
3. Never rewrite shared history (`push --force`, rebasing `main`). To update a branch from `main`, merge `main` into it.
4. Ask before any outward-facing action beyond pushing a branch and opening its pull request: comments, creating or editing issues, releases, tags, repository settings.
5. No secrets in the repository, not even as examples. CI's tokens are GitHub Actions secrets.
6. No personal data in code, tests, examples, issues or commits; fixtures use made-up names and `@example.com` addresses.

## Decide on your own

- **Branch name:** `<type>/<short-topic>` from the latest `main`.
- **Commit and pull request title:** a Conventional Commit; the type decides the release (`CONTRIBUTING.md`).
- **Tests:** every change adds or updates a test that fails without it.
- **Docs the change makes wrong:** update them in the same pull request. A module's description goes in its part's file under `docs/architecture/` (one bullet per module); `docs/architecture.md` keeps one short line per folder.
- **Working notes and plans:** in `.plan/` (ignored by git).

## Ask first

- A new dependency or tool.
- A change people already rely on (a format, an interface, a default): that's a breaking change.
- Changes to CI, releases or repository settings beyond what the issue asks.
- A decision that deserves an ADR (`docs/adr/`): propose it, don't settle it alone.
- Work that grows past its issue: suggest a follow-up issue instead.

## Workflow

1. Every change starts from a GitHub issue (format in `CONTRIBUTING.md`). One issue, one branch, one pull request.
2. Make the change with its tests and docs; run the checks below before every push.
3. The pull request follows `.github/pull_request_template.md` and ends with `Closes #<issue>`. It's squash merged, so its title becomes the commit on `main`.

## Checks

```sh
npm ci
npm test
```

## Code rules that bite

- **Free only.** No paid service, API or plan without an ADR. Open-Meteo requests are batched (all spots per call) and every scheduled run, KV write and D1 query stays inside the free tiers.
- **Forecasts are probabilities.** Every number shown says where it comes from and how confident it is. AI text only quotes values the code computed; it never invents conditions.
- **Units and time are explicit:** cm, °C, km/h, metres above sea level. Store UTC, show Europe/Warsaw.
- **Snow water becomes cm in one place:** `src/core/snow-cm.ts` (#193). Never convert anywhere else, with the density table or a fixed ratio. `src/cli/conventions.test.ts` fails if any other file mentions the density table, or Open-Meteo's 0.7 outside turning its own snowfall back into water; a bare number it can't see, so review for it.
- **Config and data:** the spot catalogue and scoring weights live in versioned config files; personal data (homes, favourites, trips, ratings) lives in D1, always scoped by user.
- **Portable core:** the model, scoring and snowpack code use no Cloudflare APIs. Users, storage and notifications each sit behind one interface.
- **Modular code (`docs/adr/0011`):** one job per module and function, tunable settings passed in with defaults, one source per shape; split a file before it keeps growing.
- GitHub Actions are pinned to a full commit SHA with the version in a comment.

## Code review

Claude reviews each pull request when it's opened or marked ready (`.github/workflows/claude-review.yml`); `@claude review` in a comment asks for another pass (only the owner, members and collaborators can start it). When reviewing, look first at what CI can't see:

- **Scoring and snowpack changes** come with a fixed weather test case that shows the expected change in the ranking.
- **Missing or late data** (no bulletin, an API down) never crashes a run and is never shown as current.
- **Safety:** avalanche information is never hidden, softened or shown out of date.
- **Free budget:** new scheduled runs, KV writes or API calls are counted against the free limits.
- **Modular code (`docs/adr/0011`):** a module or function doing several jobs, a hard-coded threshold that will be tuned, a shape written out twice, or I/O mixed into the core.
- **Tests:** a change without a test that fails without it.
- **No personal data or secrets** in code, tests, docs or examples.

Label each finding **blocking**, **should fix** or **nit**. Skip what the checks already catch. The summary is a checklist of these points and the definition of done in `CONTRIBUTING.md`, then the verdict. If nothing important turns up, keep it short.
