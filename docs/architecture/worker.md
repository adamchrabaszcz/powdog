# `src/worker/`, `wrangler.jsonc`, `migrations/`

The Cloudflare Worker (ADR 0002, 0012). Back to [the architecture](../architecture.md).

## `src/worker/`

- `index.ts` is the router: `GET /` is the public landing page (#259, ADR 0019), outside Access and handled before any sign-in check: a person with a valid Access login cookie gets a 302 to `/app`, anyone else the landing page from `src/web/`, never cached; it reads nothing from D1 or KV and creates no user. `GET /app` is the phone page from `src/web/`, served with a policy that allows one script, the home script by its hash, sends only to its own address and loads only images and the manifest from there, and with `Permissions-Policy: geolocation=(self)` (ADR 0015). A write to `/api/me/…` must come from a person's browser sign-in, with the Worker's own `Origin` (403 otherwise, a missing one too) and as `application/json` (415 otherwise; `sameOriginJson`); there are no CORS answers. `PUT /api/me/notifications` takes `{"step": "start" | "test" | "confirm" | "off"}` (400 otherwise) and answers the state, with `testSent` for start and test. `PUT /api/me/settings` (#224) takes a change checked strictly in core (`settings.ts`; 400 naming the field, never the value), lays it over the stored settings, saves and answers `{ settings }`. `GET /app` passes the user's notifications and settings to the page apart from the view, so neither reaches `/api/latest.json`, and the catalogue's spots for More's "Check a spot". `GET /app/spot/<id>` (#230), one pattern, is a spot's page from `src/web/` behind the same sign-in check (a service token may read) and with the same headers as `/app`: the id is only matched against `config/spots.json` (404 page otherwise, before the run is read), 503 without a run; it reads only the latest run and the user, as `/app` does. `/brand/…` never reaches the Worker: Cloudflare serves `docs/brand/` as files first.
- `identity.ts` is `getUser(request)`, the one place that knows who is asking (ADR 0009, 0010): a person signed in through the browser, or a service token linked to them that may only read. `signedIn(request)` is the landing page's check (#259, ADR 0019): the `CF_Authorization` cookie (`accessCookie`) verified by the same `accessIdentity` with the same cached keys (`accessFor`), a person's only, no user looked up; any failure is "not signed in".
- `access.ts` checks the Cloudflare Access token (Web Crypto, the team's keys cached per isolate, fetched again at most once a minute).
- `users.ts` finds or creates the user and keeps their home base, ntfy topic (`topicOf`, `setTopic`; the topic stays out of `User`, which goes into views) and settings (`settingsOf`, read leniently through core, stored junk reads as the defaults; `saveSettings`, none stored as null; #224).
- `notifications.ts` is a user's notifications (#172): off, connecting or on. Start makes a topic ("powdog-" and 24 random letters and digits) that waits in KV (`ntfy-pending:<user>`, expiring after 7 days) and sends a test message; confirm ("I got it") moves it into `users.ntfy_topic`, where the alerts read it; off clears both. The topic is never in an answer or a log; a failed test is logged by user and reason.
- `alerts.ts` sends each user with a topic their new snowfall heads-ups and pick alerts after a stored run (the rules in core `snow-alerts.ts` and `alerts.ts`, remembered per user in KV).
- `start-collector.ts` is the hourly cron's start of the collect workflow at the collect hours, through GitHub's API (ADR 0013).
- `watch.ts` is the hourly cron's missed-run watch (the rule in core `watch.ts`), sending through `notify.ts` (ntfy, ADR 0007).
- `ingest.ts` takes the collector's run (outside Access: size cap, signed time, the HMAC signature from `sign.ts`, a whole run, then `store()`).
- `store.ts` keeps runs in D1 and the latest in KV; D1 decides whether a run is newer.
- Tests run the real migration SQL in Node's built-in SQLite behind small D1 and KV stand-ins (`fake-cloudflare.ts`), with a made-up Access team (`access-fixture.ts`).

## `wrangler.jsonc`

The Worker's config: KV and D1 (EU) bindings, the Access team and audience, the repository whose collector the cron starts (`COLLECT_REPO`), and the hourly cron for that and the missed-run watch; the owner fills in the ids once (README).

## `migrations/`

The D1 schema, applied in order by `wrangler d1 migrations apply`: runs, the lean forecast history, users and favourites; service tokens linked to users; each user's ntfy topic; each user's settings (JSON with only what they changed, #224).
