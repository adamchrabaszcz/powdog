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
                             ├─ snow stations: measured depth from SYNOP (OGIMET), ČHMÚ and GeoSphere (ADR 0017)
                             ├─ LiftRadar: what's open, each lift and route by name, per resort (ADR 0018)
                             ├─ core: snowpack model, front detection, shared scoring per riding mode
                             └─ one signed POST ─► Worker /api/ingest (outside Access)
Worker /api/ingest ─► store(): checks the signature, keeps only a newer run, then
                             ├─ KV: the latest shared result and the alerts already sent
                             ├─ D1: forecast history (one lean row per spot and run)
                             ├─ personal step per user, then ntfy notifications
                             └─ AI digest, once or twice a day (Workers AI)
Worker: scheduled() ─► hourly: at 04, 10, 16 and 22 UTC starts the collector; alerts the owner when the latest run is over 8 h old
Worker: fetch()   ─► /api/latest.json: shared result + the user's personal step, flagged out of date after 8 h (behind Cloudflare Access)
                  ─► /app: the phone page, the same view as HTML the Worker builds, one hash-pinned script for saving settings (#150, ADR 0015, behind Cloudflare Access)
                  ─► /app/spot/<id>: one catalogue spot's scores in every mode and its tours map, the map's module from /app/tours-map.js (#230, #338, behind Cloudflare Access)
                  ─► /: the public landing page, no script; signed in, on to /app (#259, ADR 0019)
                    D1: users, home base, favourites, trips, ratings
Static assets     ─► /brand/…: docs/brand/ as plain files, the logo, app icons and web app manifest (#156; public, outside Access, ADR 0019)
                  ─► /vendor/maplibre-gl/…: MapLibre GL's copy for a spot's tours map (#338; public)
                    later, parts of the dashboard that need a script, like the fronts map (#8; behind Cloudflare Access)
macOS             ─► a SwiftBar script that reads /api/latest.json with a read-only Access service token from the Keychain
```

- **Shared vs personal:** conditions are computed once per spot in the shared catalogue; each user's ranking reorders them with that user's settings ([ADR 0009](adr/0009-multi-user-ready.md); how settings are stored and changed: [ADR 0015](adr/0015-settings-per-user.md)).
- **Portable core:** the model, scoring and snowpack code are plain TypeScript with no Cloudflare APIs. Users (`getUser(request)`), storage and notifications (`notify(user, message)`) each sit behind one interface ([ADR 0010](adr/0010-portability-and-growth.md)).

## Layout

One short line per folder here; each part's modules are described in its own file under [`architecture/`](architecture/), one bullet per module. A change to a module updates its bullet there.

| Path | What |
| --- | --- |
| `.github/workflows/` | CI, the format check, releases, the Claude review, the spot request check (`spot-check.yml`, ADR 0021), the owner's corrections (`spot-set.yml`) and its pull request (`spot-accept.yml`, ADR 0022), the collector (`collect.yml`, started by the Worker 4 times a day) and the tours files (`tours.yml`, ADR 0024) |
| `docs/` | This file, the part files in `docs/architecture/`, the decision records and the guides: `app.md`, `menubar.md`, `tours.md` and `self-hosting.md` |
| `docs/brand/` | The logo in colour and one ink, the simple icon, the menu bar icons for light and dark menu bars (`menubar-light`, `menubar-dark`: SVG source, PNG at 2x), and the GitHub App `powdog-suggest`'s logo (`suggest-bot`: SVG source, PNG 512×512, #274) |
| `docs/vendor/` | MapLibre GL's committed copy for the tours map (#338, ADR 0024): `maplibre-gl/` with its module, worker, stylesheet and licence, served as files like `docs/brand/`; a test checks it is the installed package's version |
| `config/` | Versioned shared config: the spots, the snow stations, the scoring weights, each model's known gaps, the parks' dog rules, the tours model and the manifest of its builds in R2; never personal data. [config.md](architecture/config.md) |
| `src/core/` | The model, scoring and snowpack: plain TypeScript, no Cloudflare APIs (ADR 0010). [core.md](architecture/core.md) |
| `src/core/picks/` | The local pipeline: real data → per-spot days → scores → the text report. [core.md](architecture/core.md#srccorepicks) |
| `src/core/tours/` | One spot's tours file (ADR 0024): modelled loops, ways down and steep slopes from heights and OpenStreetMap. [core.md](architecture/core.md#srccoretours) |
| `menubar/`, `src/menubar/` | The SwiftBar plugin and its text. [menubar.md](architecture/menubar.md) |
| `src/web/` | The phone page (#150, ADR 0002), no I/O; one hash-pinned script for saving settings (ADR 0015). [web.md](architecture/web.md) |
| `src/cli/` | Command-line entry points (`npm run picks`, `npm run collect`, `npm run spot-check`, `npm run spot-verify`, `npm run spot-add`, `npm run spot-set`, `npm run tours-build`, `npm run tours-plan`, `npm run tours-manifest`). [collector.md](architecture/collector.md#srccli) |
| `src/collector/` | The collector (ADR 0012): fetches, scores, signs and posts a run. [collector.md](architecture/collector.md) |
| `src/worker/` | The Cloudflare Worker (ADR 0002, 0012). [worker.md](architecture/worker.md) |
| `wrangler.jsonc` | The Worker's config. [worker.md](architecture/worker.md#wranglerjsonc) |
| `migrations/` | The D1 schema. [worker.md](architecture/worker.md#migrations) |
| `package.json`, `tsconfig.json`, `tsconfig.cli.json`, `tsconfig.worker.json` | Scripts and the strict TypeScript setup: the core has no `fetch` or `console`, the CLI config adds them, the Worker config adds Cloudflare's types; `npm test` runs the three typechecks and the Vitest tests |
