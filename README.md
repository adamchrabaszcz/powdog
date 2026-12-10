# powdog

<img src="docs/brand/logo-colour.svg" alt="powdog logo: a folded-paper dog head in ski goggles" width="120">

[![test](https://github.com/adamchrabaszcz/powdog/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/adamchrabaszcz/powdog/actions/workflows/test.yml)

Powder radar for lift, splitboard and dog tours, and sunny piste days when there's no powder: where and when the best snow is, from free forecasts and avalanche bulletins, in the macOS menu bar, a web dashboard and phone notifications.

## Run it

```sh
npm ci
npm test
```

### Today's picks, on your machine

```sh
npm run picks
```

Fetches the latest forecasts for every spot in `config/spots.json` from Open-Meteo, builds each spot's snowpack and prints the top 3 spots per riding mode (lift, splitboard, splitboard with the dog, and piste: sun, light wind, firm snow, a frozen night before a sunny day on the side that softens first, no ice and the resort's size, on the groomed runs) for today and the next two days, with the reasons and how sure the forecast is. Resorts make their own snow, so a piste pick never says what's open: check before going. For the same reason a piste pick's confidence doesn't come from the natural snow on the ground but from the sun: how far the models agree on the cloud in the day's sunniest stretch. When fewer than 3 spots qualify, the closest ones that dropped out fill the list, marked `–` and "out:" with every rule they failed. Under each pick, the snow at the spot's base, approximate: `~ base 0 cm (690 m) · snow from ~900 m`. It's the top's forecast moved down, the temperature raised by 0.65 °C per 100 m (`base.lapseRateCPer100m` in `config/scoring.json`), our rain/snow split and snowpack at the base's height, and on a day with new snow, how far down it falls (the freezing level in its snowing hours); scores don't use it (ADR 0016). A PLAN AHEAD section looks further, days 4–14 (the ensemble's 15th day ends at noon UTC): per range, the two days with the best chance of 20+ cm, counted over the 51 runs of ECMWF's ensemble ("Krkonoše · Thu 10–Fri 11 Dec: 57% chance of 20+ cm at Špindlerův Mlýn (most runs 5–41 cm, of 51)"), from a 40% chance (`planAhead` in `config/scoring.json`). It's a coarse outlook: chances and timing, amounts often run low in the mountains. It needs Node 24 and an internet connection, and makes three requests to Open-Meteo (the forecast, KNMI's snow depth, the ensemble). Avalanche levels aren't read yet: where a bulletin exists, check it yourself.

Dog days are short trips, a piste day is a day trip, and a closer tour comes first. To leave out dog spots more than about 2.5 hours' drive away, count the drive on piste days (free up to 2.5 h, 10 points off for each hour beyond, out beyond 5 h) and on split days (free up to 3 h, 10 points off for each hour beyond, never out), copy `config/home.example.json` to `config/home.local.json` and put your home's `lat` and `lon` in it. That file is git-ignored and never leaves your machine. Drive times are estimates from the straight-line distance, not routes. The file is a stopgap for this local command: once the Worker runs (#24), your home base is a personal setting kept per user in D1 (ADR 0009).

### The menu bar (macOS)

The best pick in the menu bar, with its day and a confidence circle (green high, yellow medium, red low; filled when the pick is worth going for), next to the powdog icon (in colour on a light menu bar, white on a dark one). The spot is named only when it's worth going for, at the same score a pick alert needs (`alerts.minScore` in `config/scoring.json`, 70): `Sat · Czarna Góra 84 ●`; otherwise `Sat · 62 ○`. The menu has one line per mode and day with that day's best pick, the best of all in bold green with ◀ (which also shows its mode; a powder day always wins: ⛷ Piste takes the title, the ◀ and alerts only when no powder pick is worth going for); each line opens the reasons (the avalanche line first), the confidence in words, the snow at the base, approximate (`~ base 0 cm (690 m) · snow from ~900 m`, ADR 0016), and the day's other picks and near misses. When a bulletin rates only part of a spot's heights, its avalanche line says so: `(1 above 1300 m, not rated below: read the bulletin; ~ no snow at the base)`, the last part only when our base reads no snow there. When a big snowfall is coming (the same rule as the phone heads-up: 15 cm or more in 48 h), a line per range sits above the modes, worded over the whole storm as the heads-up is, `❄ Masyw Śnieżnika   19–31 cm   Thu–Fri`, opening on the snowiest spot, each model's figure and the best pick after it. Under them, **📅 Plan ahead**: a line per range with a likely snowfall in days 4–14, `Krkonoše · Wed 9–Thu 10 Dec · 51% of 20+ cm`, opening on its spot, the runs' range and when ECMWF's ensemble was read (once a day, by the 10:00 UTC run; shown for up to 48 h, then left out rather than shown stale). "Data problems" lists only what's really wrong with the forecast data; "Model coverage" says once where a model has no data by design (ICON-D2 outside central Europe, or before and after its range; the list of each model's known gaps is in `config/models.json`) and what's used instead. Refreshed every 30 minutes by [SwiftBar](https://swiftbar.app); its **About** item shows the logo, what the plugin needs and a link back here. It only reads your picks from the Worker, through a read-only Access service token; until that's set up it says so.

```sh
brew install --cask swiftbar
mkdir -p ~/Library/Application\ Support/SwiftBar/Plugins
ln -sf "$PWD/menubar/powdog.30m.ts" ~/Library/Application\ Support/SwiftBar/Plugins/
defaults write com.ameba.SwiftBar PluginDirectory ~/Library/Application\ Support/SwiftBar/Plugins
open -a SwiftBar
```

**Your live picks**, through an Access service token that may only read:

1. Zero Trust → **Access controls → Service credentials → Service tokens → Create**: name `powdog menu bar`, duration a year (the menu bar says when it has expired). Copy the Client ID and the Client Secret; the secret is shown once.
2. Put both in the Keychain, never in a file; each command asks for the value:
   ```sh
   security add-generic-password -s powdog-menubar -a client-id -w
   security add-generic-password -s powdog-menubar -a client-secret -w
   ```
3. The Worker's Access application → **Policies → Add**: action **Service Auth**, include **Service Token** → `powdog menu bar`.
4. Link the token to your user once (the Client ID isn't a secret; you must have signed in in the browser once):
   ```sh
   npx wrangler d1 execute powdog --remote --command "INSERT INTO service_tokens (client_id, user_id, label, created_at) SELECT '<client id>', id, 'menu bar', strftime('%Y-%m-%dT%H:%M:%SZ', 'now') FROM users WHERE email = '<your email>'"
   ```

### The collector

```sh
npm run collect
```

One collector run: the same forecasts and scoring as `npm run picks`, for every spot, mode and day, without anyone's home base, plus a small compressed forecast row per spot for later checks. It also reads the avalanche bulletins (EAWS, ADR 0004) for today and tomorrow, so scoring and every view use the real danger level where a service has rated it; a bulletin without a rating, or none at all, stays "unknown", never a guess (#185). Past a bulletin's end (17:00 local for most), its level is shown grey with "bulletin for Sun 6 Dec, expired" on the phone, in the menu bar and in alerts, never as today's (#186). A bulletin that rates only a band in metres that doesn't cover a spot's base to top is said so on the phone and in the menu bar, next to its level, which scoring takes as before (ADR 0016). `npm run picks` doesn't read them. It's a dry run: it says what it would send. With `-- --post` it signs the run and sends it to `INGEST_URL` with `INGEST_KEY`; that's what the `collect` workflow does when the Worker starts it, at 04:07, 10:07, 16:07 and 22:07 UTC (ADR 0013; GitHub's own schedule never fired here). A run at or after 16:00 local (the end of the daytime window, `daytime.toHour`) scores from tomorrow, so the 16:07 and 22:07 UTC runs never propose today (#198); the Snow strip still shows today's snow.

- **When runs stop** (the Worker's GitHub token expired, the workflow turned off or failing): the Worker checks every hour and sends you one ntfy message when the latest run is over 8 hours old, once per outage. A start GitHub refused is in the Worker's logs ("collector not started").
- **Run it now:** Actions tab → `collect` → **Run workflow**. Tick **ensemble** to read plan ahead too (ECMWF's ensemble, days 4–15), which only the 10:07 UTC run does on its own (#180); or `gh workflow run collect.yml -f ensemble=true`. Locally: `npm run collect -- --ensemble`.

### The Worker, on your Cloudflare account

The Worker serves each signed-in user their picks from the latest run (`GET /api/latest.json`, and as a page for the phone at `/`, below), keeps their home base (`PUT /api/me/home`, `{"lat": …, "lon": …}`, rounded to about 1 km), turns their notifications on and off (`PUT /api/me/notifications`, `{"step": "start" | "test" | "confirm" | "off"}`, #172), keeps their own settings (`PUT /api/me/settings`, now `{"welcomeHidden": true}`; an unknown setting or a bad value gets a 400 naming the field, #224) and takes the collector's signed runs (`POST /api/ingest`). Everything stays on the free plans. Until the first run arrives, `/api/latest.json` answers 503. Once:

1. `npx wrangler login`
2. `npx wrangler kv namespace create POWDOG` and `npx wrangler d1 create powdog --jurisdiction eu`, then put your account id (`npx wrangler whoami`) and both new ids in `wrangler.jsonc`. They're identifiers, not secrets; a separate Cloudflare account for powdog keeps its credentials away from anything else you run
3. `npx wrangler d1 migrations apply powdog --remote`
4. In Cloudflare Zero Trust, an Access application for the Worker's hostname (scope: all traffic) with a policy allowing only you. Put the team domain and the application's audience tag in `wrangler.jsonc` (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`)
5. A second Access application for the same hostname with the path `/api/ingest` and a **Bypass** policy (include: Everyone), so the collector reaches it; its signature is its gate
   - And a third, the same way, for the path `/brand/*`: the logo, the app icons and the web app manifest (`docs/brand/`, served as plain files; nothing else in `docs/` is, `docs/.assetsignore`). They're public, so a phone fetches the home-screen icon without signing in. Zero Trust → **Access controls → Applications → Add an application → Self-hosted**: name `powdog brand`, the Worker's hostname with path `brand/*`, then a policy with action **Bypass**, include **Everyone**
6. The signing key, the same random value in the Worker and in the repository's Actions secrets, never printed or saved anywhere else:
   ```sh
   key=$(openssl rand -hex 32); printf %s "$key" | npx wrangler secret put INGEST_KEY; printf %s "$key" | gh secret set INGEST_KEY; unset key
   ```
   Run the same line again to rotate it, at the first suspicion of a leak: a leaked key could push fake picks
7. The missed-run alert (#77): install the ntfy app, pick a long random topic name (it works like a password: anyone who knows it can read and send to it), subscribe to it in the app, then `npx wrangler secret put NTFY_TOPIC` and type it in. Without it the Worker only logs a missed run
   - **Pick alerts** (#83) go to each user's own topic, kept on their user in D1. Each user turns them on from the phone page (#172): **More → Notifications → Turn on**, then follow the steps. The Worker makes a long random topic and sends a test message to it; install ntfy (App Store or Google Play), on Android tap **Subscribe in ntfy**, on an iPhone **Copy** the topic, then in ntfy tap +, paste, Subscribe; allow notifications. Once the test message has arrived, **I got it** turns them on; until then nothing else is sent, and an unconfirmed topic is forgotten after 7 days. **Send test message** checks it again, **Turn off** stops them, and **Connect another phone** shows the steps again. The topic is shown only on your own page, never in `/api/latest.json` or a log
     After each new run, first an **avalanche alert** (#187) when the danger at a spot you'd go to (one of your picks today or tomorrow, or a spot it put out of them, like the dog's at level 3) rises to 3 or more (`alerts.avalancheFrom`): the level, the bulletin's problems in words, which modes it affects and where to check; once per rise (again only if it rises further), forgotten once a valid bulletin puts it below 3, never from an ended bulletin or an out-of-date run. Then one message per really good pick coming up (score 70+, medium or high confidence, the next three days the run scores, from tomorrow after 16:00; `alerts` in `config/scoring.json`), once per mode, day and spot. And a **snowfall heads-up** (#84) when a range gets 15 cm or more in 48 h in the next days (`snowAlerts`): how much over the whole storm around those 48 h, the forecast's days in a row with 1+ cm (#196: the models' range and the blended total, `❄️ Karkonosze: 47–57 cm Wed–Fri+`, the "+" and "still snowing" when it reaches the forecast's last day), how many of the short-range ensemble runs bring 15+ cm in the 48 h (#102, also in the menu bar's snowfall submenu), when, and the best pick per day after the storm; once per snowfall (a long storm stays one), plus one update if the forecast grows by half; at most three ranges per run, the snowiest first. And a **plan-ahead heads-up** (#146) further out, once a day after the ensemble is read: a range with a 60% or better chance of 20+ cm in two days, 4–14 days out (`planAhead.alert`), as a chance with its source; once per snowfall, plus once more if it rises to 80%; at most two a run, at normal priority
8. The collector's start (#87, ADR 0013): put your repository in `COLLECT_REPO` in `wrangler.jsonc`. On GitHub, **Settings → Developer settings → Fine-grained tokens → Generate new token**: only your powdog repository, permission **Actions: read and write** and nothing else, an expiry date you put in your calendar. Then `npx wrangler secret put GITHUB_DISPATCH_TOKEN` and paste it in; it isn't saved anywhere else. Renew it the same way before it expires. Without it the Worker only logs that it couldn't start a run
9. Deploy with `npx wrangler deploy`, or connect Workers Builds to the repository with builds for forks' pull requests switched off

**On your phone** (#150): open the Worker's address (`https://app.<your subdomain>.workers.dev/`) and sign in through Access. The data is drawn as pictures (#174): a score is a gauge, green from 70 (worth going); confidence is three dots; a day is a row of icons with numbers (the avalanche level in its colour, sky, wind, temperature, fresh snow or a loaded crust, the snow at the base as `~N` cm, approximate (ADR 0016), the drive), bigger with a word each when opened; a bulletin that rates only part of a spot's heights is said on its avalanche line, "1 above 1300 m, not rated below: read the bulletin", the last words the link to the bulletins; snow is a bar per snowfall, as tall as its cm. Swipe left and right: **Best**, a dashboard (the best pick of the run's first two days (today or tomorrow, tomorrow or the day after from 16:00), as in the menu-bar title, on a mountain ridge, then its day as icons and its avalanche line, the reasons a tap away; a tile per way of riding with its best day; the snow coming as bars, tap for Snow; and which day is good for what, a square per mode and day), **Snow** (one card per range, with a strip of the next 15 days under one day axis that stays in view: a bar per day, solid for the forecast's days 1–3, striped for plan ahead's days 4–15, each with a light cap up to what the snowier ensemble runs bring and a dot that fills with the chance of 10+ cm that day (days 1–3 from ICON's short-range ensembles, read every run, #102); a line under each storm, days in a row with snow (1+ cm in the forecast, a 3+ cm likely day in plan ahead; `snowStorm`), solid over the forecast and dashed over plan ahead, with its total; a legend at the bottom says which is which; tap a card for a group per storm, "Wed 9–Tue 15 total": a bar per model over the forecast's days with plan ahead's likely stacked on top, striped, or for a storm only in plan ahead the ensemble runs' low, likely and high over its days), a screen per mode, **Lift**, **Split**, **Dog** and **Piste** (a card per day with its best spot, gauge, confidence and day as icons, "Best" on the best pick of all, whose tab has a dot; tap a day for its icons with words, the bulletin's avalanche problems as pictures (new snow, wind slab, weak layer, wet snow, gliding snow, cornices, each with a compass of its slopes and its heights), the avalanche line and every reason, the day's other spots as bars and the near misses with why they're out, each opening on the same icons, problems and reasons as the best spot (#225); an out-of-date run is marked as in the menu bar) and **More** (whether a home base is set, notifications off, connecting or on with the steps to connect the ntfy app, data problems, model coverage, **What's stored about you**, and **Sign out** next to How it works, through Access's own sign-out). A new user first sees a **welcome card** on Best (#224): what powdog is and three first steps (set your home base, turn on notifications, ✓ once on, and add it to the home screen, left out when opened from there); **Hide** puts it away for good, on every phone, and setting a home base does too. Your home base is set with **Set home from my location** (on the welcome card, or on Best while none is set, or **Update from my location** on More): the phone asks for your location once, and it's saved rounded to about 1 km (#170). It follows the phone's light or dark setting and uses its own font. Nothing is cached, and the page runs one small script, pinned by its hash, only to save the home base, send the notification steps, hide the welcome card and copy the topic (ADR 0015). **Share → Add to Home Screen** (Android: **Install app**) puts it on the home screen with the powdog icon, opening full-screen like an app.

The Worker checks Access's signed token on every request itself, so a request that gets past Access some other way still gets nothing. `/api/ingest` takes only a run signed with the key less than 10 minutes ago, whole, and newer than the latest stored one.

## Docs

- [`CONTRIBUTING.md`](CONTRIBUTING.md): how to work here
- [`AGENTS.md`](AGENTS.md): the short version for coding agents
- [`SECURITY.md`](SECURITY.md): reporting security problems
- [`docs/architecture.md`](docs/architecture.md): how it's put together
- [`docs/adr/`](docs/adr/README.md): why it's built this way
- Planned work: [GitHub issues](https://github.com/adamchrabaszcz/powdog/issues)

## Licence

The code is under the [MIT licence](LICENSE). The powdog name and the logo (the files in `docs/brand/`) are not covered by it: please don't use them for your own copy or fork.
