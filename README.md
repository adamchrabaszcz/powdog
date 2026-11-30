# powdog

<img src="docs/brand/logo-colour.svg" alt="powdog logo: a folded-paper dog head in ski goggles" width="120">

[![test](https://github.com/adamchrabaszcz/powdog/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/adamchrabaszcz/powdog/actions/workflows/test.yml)

Powder radar for lift, splitboard and dog tours: where and when the best snow is, from free forecasts and avalanche bulletins, in the macOS menu bar, a web dashboard and phone notifications.

## Run it

```sh
npm ci
npm test
```

### Today's picks, on your machine

```sh
npm run picks
```

Fetches the latest forecasts for every spot in `config/spots.json` from Open-Meteo, builds each spot's snowpack and prints the top 3 spots per riding mode (lift, splitboard, splitboard with the dog) for today and the next two days, with the reasons and how sure the forecast is. When fewer than 3 spots qualify, the closest ones that dropped out fill the list, marked `–` and "out:" with every rule they failed. It needs Node 24 and an internet connection, and makes one request to Open-Meteo. Avalanche levels aren't read yet: where a bulletin exists, check it yourself.

Dog days are short trips: to leave out spots more than about 2.5 hours' drive away, copy `config/home.example.json` to `config/home.local.json` and put your home's `lat` and `lon` in it. That file is git-ignored and never leaves your machine. Drive times are estimates from the straight-line distance, not routes. The file is a stopgap for this local command: once the Worker runs (#24), your home base is a personal setting kept per user in D1 (ADR 0009).

### The Worker, on your Cloudflare account

The Worker serves each signed-in user their picks from the latest run (`GET /api/latest.json`) and keeps their home base (`PUT /api/me/home`, `{"lat": …, "lon": …}`, rounded to about 1 km). Everything stays on the free plans. Runs reach it from the collector (#63); until then `/api/latest.json` answers 503. Once:

1. `npx wrangler login`
2. `npx wrangler kv namespace create POWDOG` and `npx wrangler d1 create powdog --jurisdiction eu`, then put your account id (`npx wrangler whoami`) and both new ids in `wrangler.jsonc`. They're identifiers, not secrets; a separate Cloudflare account for powdog keeps its credentials away from anything else you run
3. `npx wrangler d1 migrations apply powdog --remote`
4. In Cloudflare Zero Trust, an Access application for the Worker's hostname with a policy allowing only your email; leave `/api/ingest` out of it when #63 adds it. Put the team domain and the application's audience tag in `wrangler.jsonc` (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`)
5. Deploy with `npx wrangler deploy`, or connect Workers Builds to the repository with builds for forks' pull requests switched off

The Worker checks Access's signed token on every request itself, so a request that gets past Access some other way still gets nothing.

## Docs

- [`CONTRIBUTING.md`](CONTRIBUTING.md): how to work here
- [`AGENTS.md`](AGENTS.md): the short version for coding agents
- [`SECURITY.md`](SECURITY.md): reporting security problems
- [`docs/architecture.md`](docs/architecture.md): how it's put together
- [`docs/adr/`](docs/adr/README.md): why it's built this way
- Planned work: [GitHub issues](https://github.com/adamchrabaszcz/powdog/issues)

## Licence

The code is under the [MIT licence](LICENSE). The powdog name and the logo (the files in `docs/brand/`) are not covered by it: please don't use them for your own copy or fork.
