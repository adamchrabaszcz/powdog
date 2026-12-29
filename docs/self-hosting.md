# Running your own powdog

How to run powdog on your own machine and your own Cloudflare account: today's picks, the collector and the Worker. Everything stays on the free plans (one exception in [step 10](#10-its-own-address)).

For using the app, see [the phone guide](app.md); for the menu bar, [the menu bar guide](menubar.md); for the tours files, [the tours guide](tours.md).

## Today's picks, on your machine

```sh
npm run picks
```

It fetches the latest forecasts for every spot in `config/spots.json` from Open-Meteo and builds each spot's snowpack. Then it prints the top 3 spots per riding mode for today and the next two days, with the reasons and how sure the forecast is.

The modes are lift, splitboard, splitboard with the dog, and piste. A piste pick looks at sun, light wind, firm snow, a frozen night before a sunny day on the side that softens first, no ice and the resort's size, on the groomed runs.

### Piste picks

- Resorts make their own snow, so a piste pick never says what's open here: check before going (the collector reads what's open from LiftRadar, below).
- For the same reason a piste pick's confidence doesn't come from the natural snow on the ground but from the sun: how far the models agree on the sun in the day's sunniest stretch, measured in minutes of sun (#264).

### What the report shows

- When fewer than 3 spots qualify, the closest ones that dropped out fill the list, marked `–` and "out:" with every rule they failed.
- With a home base, when a top spot is more than 5 h away (`nearby.maxDriveHours` in `config/scoring.json`), a `Nearby:` line under the day names the best spots within that drive that aren't in the top 3 and aren't out. It shows their scores and how sure each is (`Ramzová 62 (medium)`): the day trips when the top 3 are far-away glaciers (#248).
- Each pick's reasons include the snow at the top that scores use: `snow 40 cm at the top` (#241: "base" until then).
- Under each pick, the snow at the spot's bottom, approximate: `~ bottom 0 cm (690 m) · snow from ~900 m`. Scores don't use it (ADR 0016). It is worked out like this:
  - It's the top's forecast moved down.
  - The temperature is asked at a weather station at the bottom's height in its valley (`basePoint` in `config/spots.json`, 14 spots, #236: valleys keep their cold air), or else raised by 0.65 °C per 100 m (`base.lapseRateCPer100m` in `config/scoring.json`).
  - The rain/snow split and snowpack are our own, at the base's height (snow below +1 °C under a freezing level up to 400 m above, calibrated on last winter's stations, #243).
  - On a day with new snow, it also says how far down the snow falls (where that split turns to rain in its snowing hours).
- Where the collector read a snow station's measured depth (ADR 0017, below), it's a line of its own under the pick: `measured 14 cm · Pec pod Sněžkou 816 m · Wed 9 Dec (SYNOP)`. `npm run picks` doesn't read the stations.

### Plan ahead

A PLAN AHEAD section looks further, days 4–14 (the ensemble's 15th day ends at noon UTC). Per range, it shows the two days with the best chance of 20+ cm, counted over the 51 runs of ECMWF's ensemble:

"Krkonoše · Thu 10–Fri 11 Dec: 57% chance of 20+ cm at Špindlerův Mlýn (most runs 5–41 cm, of 51)"

A range is listed from a 40% chance (`planAhead` in `config/scoring.json`). It's a coarse outlook: chances and timing, amounts often run low in the mountains.

### What it needs

It needs Node 24 and an internet connection. It makes four requests to Open-Meteo: the forecast, KNMI's snow depth, the bottom's temperature at its base point and the ensemble. Avalanche levels aren't read yet: where a bulletin exists, check it yourself.

### Your home base

Dog days are short trips, a piste day is a day trip, and a closer tour comes first. To leave out dog spots more than about 2.5 hours' drive away, count the drive:

- on piste days: free up to 2.5 h, 10 points off for each hour beyond, out beyond 5 h;
- on split days: free up to 3 h, 10 points off for each hour beyond, never out.

Copy `config/home.example.json` to `config/home.local.json` and put your home's `lat` and `lon` in it. That file is git-ignored and never leaves your machine. Drive times are estimates from the straight-line distance, not routes.

The file is a stopgap for this local command: once the Worker runs (#24), your home base is a personal setting kept per user in D1 (ADR 0009).

## The collector

```sh
npm run collect
```

One collector run gives the same forecasts and scoring as `npm run picks`, for every spot, mode and day, without anyone's home base. It adds a small compressed forecast row per spot for later checks.

### Avalanche bulletins

The collector also reads the avalanche bulletins (EAWS, ADR 0004) for today and tomorrow. Scoring and every view then use the real danger level where a service has rated it. A bulletin without a rating, or none at all, stays "unknown", never a guess (#185). `npm run picks` doesn't read them.

- Past a bulletin's end (17:00 local for most), its level is shown grey with "bulletin for Sun 6 Dec, expired" on the phone, in the menu bar and in alerts, never as today's (#186).
- A bulletin that rates only a band in metres that doesn't cover a spot's base to top is said so on the phone and in the menu bar, next to its level, which scoring takes as before (ADR 0016).

### Snow stations

The collector reads the snow stations too (ADR 0017, `config/stations.json`), every run, about 70 small requests a day:

- SYNOP reports through [OGIMET](https://www.ogimet.com) (WMO's essential data; two requests a run, one after the other, as it's one volunteer server);
- [ČHMÚ](https://opendata.chmi.cz)'s daily snow depth (CC BY 4.0, one file per station);
- [GeoSphere Austria](https://data.hub.geosphere.at)'s current values (CC BY 4.0, one request).

Where a station stands for a spot's top or base (within 15 km and 150 m of its height, and not a ridge the wind clears), its latest reading up to 3 days old (`stations.maxReadingAgeDays`) anchors our snowpack there. From that hour our snowpack starts from the measured depth, keeps the new snow that fell before it, and runs forward on the forecast. At the top, scores then use that depth instead of a model's, and say so: `snow 20 cm at the top (run forward from Pec pod Sněžkou's 14 cm, 816 m, Wed 9 Dec, SYNOP)`.

A reading more than 40 cm from our own depth (`stations.maxAnchorGapCm`: a drift, a sensor reading wrong) doesn't anchor. It's shown, marked far from our model. The other stations only check: shown, never moving our depth.

A source that fails is a problem line, and its spots stay model-only for that run. An older reading is never shown as current.

### What's open (LiftRadar)

The collector reads what's open at 14 resorts too (ADR 0018, `liftradar` in `config/spots.json`): each lift and route by name, from [LiftRadar (liftradar.eu)](https://liftradar.eu), CC BY 4.0. It does so every run, with 29 small requests (its index, then each resort's file and details), as `powdog` with this repository's address.

- A status applies on its own day and, marked "status of Mon 14 Dec", on the next two (`openStatus` in `config/scoring.json`). One more than 24 h old is left out.
- Lift powder needs a lift to the top running: the lifts within 150 m of the highest lift's top, or those the spot names, as Skrzyczne does. Otherwise the resort is out with "no lift to the top running", still a near miss. Where no lift's height is known, only a resort with no lift running is out.
- On the carried days only a resort closed for the season stays out. A lift stopped by the wind is a line there, not out, as the day after a storm is often the powder day.
- A top lift running above a route still closed in the high terrain is untracked snow, +10 on a day with 5 cm or more new in 72 h.
- A piste pick is out when the resort is closed or no lift runs, and its size is the km open that day (`2.1 of 12 km open, 4 of 9 lifts`).
- Without a status, both score as before.

A dry run prints each resort's status and the resorts whose top lifts aren't known.

### Sending a run

`npm run collect` is a dry run: it says what it would send. With `-- --post` it signs the run and sends it to the app's address (`config/app.json`, or `INGEST_URL`) with `INGEST_KEY`. That's what the `collect` workflow does when the Worker starts it, at 04:07, 10:07, 16:07 and 22:07 UTC (ADR 0013; GitHub's own schedule never fired here).

A run at or after 16:00 local (the end of the daytime window, `daytime.toHour`) scores from tomorrow, so the 16:07 and 22:07 UTC runs never propose today (#198). The Snow strip still shows today's snow.

### When runs stop, and running it now

- **When runs stop** (the Worker's GitHub token expired, the workflow turned off or failing): the Worker checks every hour and sends you one ntfy message when the latest run is over 8 hours old, once per outage. A start GitHub refused is in the Worker's logs ("collector not started").
- **Run it now:** Actions tab → `collect` → **Run workflow**. Tick **ensemble** to read plan ahead too (ECMWF's ensemble, days 4–15), which only the 10:07 UTC run does on its own (#180); or `gh workflow run collect.yml -f ensemble=true`. Locally: `npm run collect -- --ensemble`.

## The Worker, on your Cloudflare account

### What the Worker does

The Worker serves a public landing page at `/` (what powdog is and how to set it up; a signed-in person goes straight on to the app, ADR 0019). Everything stays on the free plans. Until the first run arrives, `/api/latest.json` answers 503.

Its routes:

- Each signed-in user gets their picks from the latest run: `GET /api/latest.json`, and as a page for the phone at `/app` (see [the phone guide](app.md)).
- A page per catalogue spot with its scores in every mode and its tours map: `GET /app/spot/<id>` (an id from `config/spots.json`, 404 otherwise, #230, #338). The map's module is at `GET /app/tours-map.js`.
- Their home base: `PUT /api/me/home`, `{"lat": …, "lon": …}`, rounded to about 1 km.
- Their notifications on and off: `PUT /api/me/notifications`, `{"step": "start" | "test" | "confirm" | "off"}` (#172).
- Their own settings: `PUT /api/me/settings`, now `{"welcomeHidden": true}`. An unknown setting or a bad value gets a 400 naming the field (#224).
- Their favourite spots: `PUT /api/me/favourites`, `{"spotId": "<id>", "favourite": true | false}`, a catalogue id only, answering `{"favourites": [ids]}`. `/api/latest.json` then carries them as `favourites`, each with its best mode per day (#268).
- Their spot suggestions, filed as "Spot request" issues: `GET /api/me/spot-search?name=&country=` and `POST /api/me/spot-suggestions`, `{"name", "country", "note"}` with `"lat"` and `"lon"` or a map link as `"point"`, and `"credit": {"name"}` if they like, answering `{"issue", "url"}`. The limit is 3 a user and 10 in all a UTC day (#274, ADR 0023).
- The collector's signed runs: `POST /api/ingest`.
- Anyone may ask for access at `/ask`, public like `/` (#270, ADR 0020). The admin accepts or turns requests down at `/app/requests` (`PUT /api/admin/requests`), and an accepted email joins the Access group the policy allows.

### Setup, once

Do these in order.

### 1. Sign in

```sh
npx wrangler login
```

### 2. Create the stores

`npx wrangler kv namespace create POWDOG` and `npx wrangler d1 create powdog --jurisdiction eu`. Then put your account id (`npx wrangler whoami`) and both new ids in `wrangler.jsonc`. They're identifiers, not secrets. A separate Cloudflare account for powdog keeps its credentials away from anything else you run.

### 3. Create the tables

```sh
npx wrangler d1 migrations apply powdog --remote
```

### 4. Access

In Cloudflare Zero Trust, make an Access application with a policy allowing only you. It covers the paths `app` and `api` of the app's hostname (not all of its traffic), and the workers.dev hostname entirely.

The landing page at `/` and the brand files at `/brand/*` stay outside it, public. The brand files are the logo, the app icons and the web app manifest (`docs/brand/`, served as plain files; nothing else in `docs/` is, `docs/.assetsignore`). So anyone can read what powdog is, and a phone fetches the home-screen icon without signing in. No Bypass is needed for them.

The Worker checks the sign-in itself on every route but `/` and `/api/ingest` (ADR 0019). Put the team domain and the application's audience tag in `wrangler.jsonc` (`ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`).

### 5. Access for the collector

A second Access application for the same hostname with the path `/api/ingest` and a **Bypass** policy (include: Everyone), so the collector reaches it. Its signature is its gate.

### 6. The signing key

The signing key is the same random value in the Worker and in the repository's Actions secrets, never printed or saved anywhere else:

```sh
key=$(openssl rand -hex 32); printf %s "$key" | npx wrangler secret put INGEST_KEY; printf %s "$key" | gh secret set INGEST_KEY; unset key
```

Run the same line again to rotate it, at the first suspicion of a leak: a leaked key could push fake picks.

### 7. Alerts (ntfy)

The missed-run alert (#77): install the ntfy app, pick a long random topic name, and subscribe to it in the app. The topic works like a password: anyone who knows it can read and send to it. Then `npx wrangler secret put NTFY_TOPIC` and type it in. Without it the Worker only logs a missed run.

Pick alerts (#83) go to each user's own topic, kept on their user in D1. Each user turns them on from the phone page; how they look and what they say is in [Alerts](app.md#alerts) in the phone guide.

### 8. Starting the collector

The collector's start (#87, ADR 0013): put your repository in `COLLECT_REPO` in `wrangler.jsonc`. On GitHub, **Settings → Developer settings → Fine-grained tokens → Generate new token**: only your powdog repository, permission **Actions: read and write** and nothing else, an expiry date you put in your calendar. Then `npx wrangler secret put GITHUB_DISPATCH_TOKEN` and paste it in. It isn't saved anywhere else. Renew it the same way before it expires. Without it the Worker only logs that it couldn't start a run.

### 9. Deploy

Deploy with `npx wrangler deploy`, or connect Workers Builds to the repository with builds for forks' pull requests switched off.

### 10. Its own address

(#257) powdog runs at `powdog.app`, a domain on the same Cloudflare account. It's the one thing here that isn't free (about the price of a domain a year).

The address is one setting, `config/app.json`, which the collector and the menu bar read (`INGEST_URL` and `POWDOG_URL` override it). The route in `wrangler.jsonc` names the same host, and the deploy makes its DNS record and certificate.

Before the first deploy with a new host, add it to each of the Access applications above (Zero Trust → **Access controls → Applications** → the app → **Edit** → its public hostnames), with the same paths. A copy of powdog without a domain of its own puts its workers.dev address in `config/app.json` and drops the route.

### 11. Asking for access

(#270, ADR 0020), in this order:

1. `npx wrangler d1 migrations apply powdog --remote` (migration 0005, the requests table)
2. In the Cloudflare dashboard, **Turnstile → Add widget** (or **Set up with Spin**, for the widget only: the code is already here) for the app's host, managed mode. Its site key goes in `TURNSTILE_SITE_KEY` in `wrangler.jsonc` (public), its secret into `npx wrangler secret put TURNSTILE_SECRET`.
3. The group of accepted people: in the dashboard a **rule group** (Zero Trust → **Access controls → Policies → Rule groups**; the API calls it an Access group). Either one your app's policy already includes, or a new one, named for the accepted people (include: your own email, so it's never empty). Not one used by other Access applications: everyone accepted would get into those too. Its id (in the page's address) goes in `ACCESS_GROUP_ID` in `wrangler.jsonc` (`ACCESS_ACCOUNT_ID` is your `account_id`).
4. **My Profile → API Tokens → Create token → Start from scratch → Start with an Account policy**: this account only, permission **Access: Organizations, Identity Providers, and Groups → Edit** (the narrowest Cloudflare has for groups; it reads them too) and nothing else, no IP filter (the Worker calls from Cloudflare's own addresses). Then `npx wrangler secret put ACCESS_API_TOKEN` and paste it in.
5. `npx wrangler secret put ADMIN_EMAIL` and type the email you sign in with: only that sign-in sees the requests.
6. Deploy
7. A new group only: the app's Access application → its policy → **Include → Rule groups** → that group, so accepted people can sign in. One the policy already includes needs nothing.

Until the widget, its secret and `ADMIN_EMAIL` are set, `/ask` says asking isn't open yet. Without the group's id or the token, Accept answers that the group isn't set up and keeps the request. Each request is told to your `NTFY_TOPIC` ([step 7](#7-alerts-ntfy)), without the email, with a link to the requests.

### 12. Suggesting a spot

Suggesting a spot from the app (#274, ADR 0023), in this order:

1. `npx wrangler d1 migrations apply powdog --remote` (migration 0006, the suggestions table)
2. On GitHub, **Settings → Developer settings → GitHub Apps → New GitHub App**: name `powdog-suggest`, any homepage (the app's address), **Webhook: Active** unticked (no webhook), **Repository permissions → Issues: Read and write** and nothing else (Metadata read comes with it), **Only on this account**. Create it, then upload `docs/brand/suggest-bot.png` as its logo, note its **App ID**, and **Generate a private key** (a `.pem` download).
3. **Install App** → only your powdog repository (the one in `COLLECT_REPO`)
4. GitHub's key is PKCS#1 ("BEGIN RSA PRIVATE KEY"); the Worker needs PKCS#8 ("BEGIN PRIVATE KEY"): `openssl pkcs8 -topk8 -nocrypt -in <downloaded>.pem -out suggest-key.pem`
5. `npx wrangler secret put SUGGEST_APP_ID` and type the App ID; `npx wrangler secret put SUGGEST_APP_PRIVATE_KEY < suggest-key.pem`; then delete both `.pem` files. The key isn't kept anywhere else (a new one is generated in the App's settings, the old one deleted there).
6. Deploy

Until the App's id and key are set, More says suggesting a spot isn't open yet. A PKCS#1 key fails each suggestion with a log line saying how to convert it. The Worker asks for a token for each suggestion, issues write in that one repository only, and files the request as `powdog-suggest[bot]`, which the spot-check bot checks like the owner's.

### 13. The tours files (R2)

(#353, [ADR 0025](adr/0025-tours-builds-in-r2.md)), in this order. Do it before the first deploy with the `TOURS` binding in `wrangler.jsonc` (a deploy fails while its bucket isn't there) and before the tours workflow next runs (a push to main that changes the model starts it too). What the files hold and how they're built is in [the tours guide](tours.md).

1. In the Cloudflare dashboard, **R2 Object Storage → Create bucket**: name `powdog-tours`, the default location, no jurisdiction (the files aren't personal data, and the workflow writes to the default endpoint), not public: the Worker reads it, after the sign-in. Or `npx wrangler r2 bucket create powdog-tours`
2. **R2 Object Storage → Manage API tokens → Create API token** (an R2 token, not an account-wide one): permission **Object Read & Write**, **Apply to specific buckets only** → `powdog-tours`, an expiry date you put in your calendar. Copy its **Access Key ID** and **Secret Access Key** at once (the secret is shown only then), and your account id (`npx wrangler whoami`).
3. The repository's Actions secrets, typed in, never saved anywhere else: `gh secret set R2_ACCOUNT_ID`, `gh secret set R2_ACCESS_KEY_ID`, `gh secret set R2_SECRET_ACCESS_KEY`. Renew the token the same way before it expires, and delete the old one in the dashboard.
4. Deploy. The tours workflow's next run builds every spot the manifest names no build for (by hand: Actions tab → `tours` → **Run workflow**, empty: every spot). Merging its pull request and deploying makes the files live.

Without the three secrets the workflow's upload says "the R2 bucket isn't set up" and fails. Without the binding `/app/tours/<id>.json` answers 503.

### Access's signed token

The Worker checks Access's signed token on every request itself, so a request that gets past Access some other way still gets nothing. `/api/ingest` takes only a run signed with the key less than 10 minutes ago, whole, and newer than the latest stored one.
