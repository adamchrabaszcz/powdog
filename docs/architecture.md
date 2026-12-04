# Architecture

How powdog is put together. Why it's built this way is in `docs/adr/`; what gets built next is in the [GitHub issues](https://github.com/adamchrabaszcz/powdog/issues).

Keep this to what a newcomer needs before changing something: the parts, where each lives, how data flows between them. Update it in the pull request that changes the structure.

## The parts (planned)

```
Worker cron, 4× a day ─► starts the collect workflow on GitHub Actions (ADR 0013)
GitHub Actions ─► collect()   (+ once a day: past weather and ensemble)
                             │  the same core as `npm run picks`; no personal data, no Cloudflare token (ADR 0012)
                             ├─ Open-Meteo: forecast from ECMWF (9 km), GFS, ICON-D2 and DMI HARMONIE (~2 km), ICON-EU (7 km, ICON-D2's stand-in), KNMI HARMONIE snow depth (a second request), ensemble, past weather, pressure levels (batched, summit elevation)
                             ├─ EAWS feed: avalanche danger per region, with each bulletin's validity
                             ├─ core: snowpack model, front detection, shared scoring per riding mode
                             └─ one signed POST ─► Worker /api/ingest (outside Access)
Worker /api/ingest ─► store(): checks the signature, keeps only a newer run, then
                             ├─ KV: the latest shared result and the alerts already sent
                             ├─ D1: forecast history (one lean row per spot and run)
                             ├─ personal step per user, then ntfy notifications
                             └─ AI digest, once or twice a day (Workers AI)
Worker: scheduled() ─► hourly: at 04, 10, 16 and 22 UTC starts the collector; alerts the owner when the latest run is over 8 h old
Worker: fetch()   ─► /api/latest.json: shared result + the user's personal step, flagged out of date after 8 h (behind Cloudflare Access)
                    D1: users, home base, favourites, trips, ratings
Static assets     ─► the dashboard (behind Cloudflare Access)
macOS             ─► a SwiftBar script that reads /api/latest.json with a read-only Access service token from the Keychain
```

- **Shared vs personal:** conditions are computed once per spot in the shared catalogue; each user's ranking reorders them with that user's settings ([ADR 0009](adr/0009-multi-user-ready.md)).
- **Portable core:** the model, scoring and snowpack code are plain TypeScript with no Cloudflare APIs. Users (`getUser(request)`), storage and notifications (`notify(user, message)`) each sit behind one interface ([ADR 0010](adr/0010-portability-and-growth.md)).

## Layout

| Path | What |
| --- | --- |
| `.github/workflows/` | CI, the format check, releases, the Claude review and the collector (`collect.yml`, started by the Worker 4 times a day) |
| `docs/` | This file and the decision records |
| `docs/brand/` | The logo in colour and one ink, the simple icon, and the menu bar icons for light and dark menu bars (`menubar-light`, `menubar-dark`: SVG source, PNG at 2x) |
| `config/` | Versioned shared config: the spot catalogue (`spots.json`) and its JSON Schema, the scoring weights (`scoring.json`), and each model's known gaps (`models.json`: spots outside its area, how many days late its past may start, where its forecast ends; a spot added to the catalogue needs a decision there too); never personal data. The only exception is git-ignored and never committed: `*.local.json` personal settings for the local command (`home.local.json`, template `home.example.json`), a stopgap until the Worker keeps them in D1 per user (#24, ADR 0009) |
| `src/core/` | The model, scoring and snowpack: plain TypeScript, no Cloudflare APIs (ADR 0010); tests sit next to the code as `*.test.ts`. `drive.ts` estimates the drive from a home base the caller passes in; `personal.ts` is the personal step, applying one user's settings (now the dog's drive limit) to the shared scores; `store.ts` is the storage interface (`SharedRun`, the collector-to-Worker contract) with an in-memory store for tests; `serve.ts` turns the latest run into one user's picks (top spots and near misses per mode and day), out of date after 8 h; `run-check.ts` refuses a partial run before it's stored; `alerts.ts` decides which picks are worth a message; `snowfall.ts` sums new snow per spot and day, which the run carries, and `snow-alerts.ts` finds the big snowfalls coming (`upcomingSnowfalls`, which `serve.ts` passes to the menu bar too, #97) and decides when a range gets a heads-up; `labels.ts` names modes and days the same everywhere people read them; each mode scores in its own file in `scoring/` (`lift.ts`, `splitboard.ts`, `dog.ts`, and `piste.ts`, #106, for sunny groomed-run days; `POWDER_MODES` are the other three); `precedence.ts` makes a powder day always win: Piste leads the menu-bar title and ◀, pick alerts and the snowfall heads-up's "After it" only where no powder pick is worth going (`alerts.minScore`), one rule for all three; `withOurSplit` in `picks/days.ts` splits each model's precipitation into snow and rain at the summit by its freezing level, before anything reads them (`split`, #122, ADR 0014); `withStandIns` in `scoring/day.ts` keeps ICON-EU only where ICON-D2 has no value (`standIns`, #114), so the two never count together; the depth check in `scoring/parts.ts` trusts the models in `confidence.depthTrusted` (ICON-D2, or ICON-EU outside its area, and KNMI, whose depth comes in its own request, `picksDepthQuery`, merged per spot by `mergeSeries`, #119): confidence is the worse of how well our snowpack agrees with their mean and how well they agree with each other, the other models can only cap it at medium (#99); `withoutIgnoredDepths` leaves out a model's depth on ground it can't be read for (`depth.ignoreOn`: KNMI on glaciers); `collect-schedule.ts` says which UTC hours start a collector run; `coverage.ts` tells a model's known gaps from real data problems, only those `config/models.json` lists, and words them once, with their spots (#98); `history.ts` is the lean forecast row kept per spot and run (ADR 0005). The snowpack (`snowpack/`) is built per side a spot is ridden on (`exposure` in `config/spots.json`): `sun.ts` works out the sun on that slope from the place, the time and the cloud cover, and the walk adds its warmth to the surface; ranking keeps each spot's best side, and `scoring/side.ts` names the side when it changes the surface (#68) |
| `src/core/picks/` | The local pipeline: real data → per-spot days → scores → the text report |
| `menubar/`, `src/menubar/` | The SwiftBar plugin (`powdog.30m.ts`: reads `/api/latest.json` with the token from the Keychain; no logic on the Mac, ADR 0002; its icon comes from `docs/brand/menubar-light.png` or `-dark.png` by the macOS appearance) and its text (`render.ts`, no I/O: the title, one line per mode and day, the rest in submenus) |
| `src/cli/` | Command-line entry points (`npm run picks` fetches and prints; `npm run collect` is one collector run, a dry run unless `--post`) |
| `src/collector/` | The collector (ADR 0012): `collect()` fetches (the forecast, then KNMI's snow depth, which it can go without, #119; `retrying` tries each up to 3 times on a passing fault, #118), scores with the core and builds the lean history rows; `send()` signs the run and posts it. Web-standard APIs only, so the Worker could run it on Workers Paid; the workflow is `.github/workflows/collect.yml`, started by the Worker |
| `src/worker/` | The Cloudflare Worker (ADR 0002, 0012). `index.ts` is the router; `identity.ts` is `getUser(request)`, the one place that knows who is asking (ADR 0009, 0010): a person signed in through the browser, or a service token linked to them that may only read; `access.ts` checks the Cloudflare Access token (Web Crypto, the team's keys cached per isolate, fetched again at most once a minute); `users.ts` finds or creates the user and keeps their home base; `alerts.ts` sends each user with a topic their new snowfall heads-ups and pick alerts after a stored run (the rules in core `snow-alerts.ts` and `alerts.ts`, remembered per user in KV); `start-collector.ts` is the hourly cron's start of the collect workflow at the collect hours, through GitHub's API (ADR 0013); `watch.ts` is the hourly cron's missed-run watch (the rule in core `watch.ts`), sending through `notify.ts` (ntfy, ADR 0007); `ingest.ts` takes the collector's run (outside Access: size cap, signed time, the HMAC signature from `sign.ts`, a whole run, then `store()`); `store.ts` keeps runs in D1 and the latest in KV; D1 decides whether a run is newer. Tests run the real migration SQL in Node's built-in SQLite behind small D1 and KV stand-ins (`fake-cloudflare.ts`), with a made-up Access team (`access-fixture.ts`) |
| `wrangler.jsonc` | The Worker's config: KV and D1 (EU) bindings, the Access team and audience, the repository whose collector the cron starts (`COLLECT_REPO`), and the hourly cron for that and the missed-run watch; the owner fills in the ids once (README) |
| `migrations/` | The D1 schema, applied in order by `wrangler d1 migrations apply`: runs, the lean forecast history, users and favourites; service tokens linked to users; each user's ntfy topic |
| `package.json`, `tsconfig.json`, `tsconfig.cli.json`, `tsconfig.worker.json` | Scripts and the strict TypeScript setup: the core has no `fetch` or `console`, the CLI config adds them, the Worker config adds Cloudflare's types; `npm test` runs the three typechecks and the Vitest tests |
