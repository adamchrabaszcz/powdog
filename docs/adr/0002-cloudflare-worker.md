# 0002. One Cloudflare Worker stores and serves

- Status: Accepted
- Date: 2026-11-27
- Changed: 2026-11-29, the collector moved out of the Worker into its own record, [0012](0012-collector-on-github-actions.md), because a free cron run gets 10 ms of CPU and one run needs about 170 ms
- Changed: 2026-12-06, the dashboard's first piece, the phone page (#150), is HTML the Worker builds per request (`GET /`, behind Access), not static assets that fetch the API: one request shows everything, even on a weak signal in the mountains; there's no client bundle to build or test; and its text comes from the same core labels as the menu bar. No script in the page and nothing loaded from elsewhere (a content security policy enforces it), never cached. Screens are swiped left and right with CSS scroll snap, one per subject in the menu bar's fixed order (Best, Snow, Lift, Splitboard, Dog, Piste, More), so each is always the same number of swipes away; details open in place (`<details>`). The phone's own font (SF Pro on an iPhone, Roboto on Android), nothing downloaded; colours from the logo, light and dark from the phone's setting. Static assets come back when a part needs a script (the fronts map, #8)
- Changed: 2026-12-06, static assets serve `docs/brand/` at `/brand/…` (#156): the logo, the home-screen icons and the web app manifest, public through an Access Bypass for that path (they aren't secret, and a phone fetches the icon without signing in). Only that folder is served (`docs/.assetsignore`). The page links them, so the logo stays in `docs/brand/` alone, outside the MIT licence, as the README says; its policy allows images and the manifest from its own address
- Changed: 2026-12-06, the phone page is one app frame (#162): a top bar with the tabs and a bottom bar with the dots stay, only the content slides between them. The tab underline, the dot pill and the small logo follow the finger through CSS scroll-driven animations (Chrome on Android since 2023, Safari on iOS since 26), so the page still runs no script; on an older phone they stay still and each screen names itself. Best's big header scrolls up under the bar, as a phone's own apps fold a large title

## Context
powdog needs a job that runs a few times a day (4 forecast runs, ADR 0003), a small API, a dashboard and a place to keep a little state, all free. A Mac-only script (launchd) would work for one person but not online, on a phone or for friends. Where the job itself runs is [ADR 0012](0012-collector-on-github-actions.md); this record is everything else.

## Decision
One Cloudflare Worker: it receives each collector run and stores it, `fetch()` serves `/api/*`, and the dashboard is served as the Worker's static assets. State lives in KV (latest results, alerts already sent) and D1 (catalogue, history, personal data). Cloudflare Access protects the dashboard and the API, except the signed ingest endpoint (ADR 0012). Pull requests get preview deployments.

## Consequences
- Free tier limits apply (CPU time per invocation, KV writes per day, D1 size); the Worker's work is kept small enough to stay well inside them (ADR 0008).
- The Mac side is only a SwiftBar script reading `/api/latest.json`; no logic runs on the Mac.
- Code that touches Cloudflare is kept at the edges so the core can move (ADR 0010).
