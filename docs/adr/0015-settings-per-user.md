# 0015. Settings per user: stored as changes, saved by one small script

- Status: Accepted
- Date: 2026-12-09
- Changed: 2026-12-09, the script may also copy a value shown on the page to the clipboard, for the ntfy topic on an iPhone, whose ntfy app doesn't open `ntfy://` links (#172)
- Changed: 2026-12-20, the script may also re-read the phone page after a star is saved and move the fresh Your spots in, same-origin, without writing markup from text (#276)

## Context
Everything but the home base is one config for everyone (`config/scoring.json`), and the home base is set by hand with `PUT /api/me/home` from the browser console. Testers need their own home base, drive limits and notifications, set from the phone page. The page has had no script (#150).

## Decision
- **Storage:** one `settings` JSON column on `users`, with only what the user changed. Anything unset comes from `config/scoring.json`, so a new setting needs no migration and a reset clears the column. The home base and the ntfy topic keep their own columns. Every row is the user's own (ADR 0009).
- **Checked in core:** one function checks the settings and keeps them in bounds, before saving and again when reading. A stored value that no longer passes falls back to the default and never breaks a view.
- **Saved by one small script on the phone page,** pinned by its hash in the CSP (`script-src 'sha256-…'`, `connect-src 'self'`). It does only two things: ask the phone for its location, and send changes as JSON to the `/api/me/…` routes. No framework, no outside script, no form posts (`form-action` stays `'none'`). The page still reads fully without the script.
- **Who can save:** only a person signed in through the browser; a service token stays read-only. Only from the page's own origin: the Worker refuses a write unless its `Origin` header is its own and its content type is `application/json`, and answers no cross-site (CORS) requests, so another site's request fails its preflight. The CSP doesn't cover this: `connect-src` only limits where our page sends requests, not who sends them to us.
- **The home base** comes from the phone's location (`Permissions-Policy: geolocation=(self)`). The Worker rounds it to about 1 km before saving, and it's never logged.
- **What reads them:** the personal step (drive limits, #217), the views and alerts (modes, #171), and the alerts (kinds, pause, #172).
- **Never logged:** no setting is written to a log; an error names the field, not its value.
- **Avalanche information stays:** no setting hides, softens or delays the avalanche information shown with a spot.
- **Export and reset** come with friends (#12, #173). The test stage doesn't need them.

## Consequences
- Adding a setting means a default in config, a check in core and a field on the page, with no migration.
- The page is no longer script-free: the one script is small, pinned, and must stay that way. A second script or an outside library would need a new record.
- The location prompt is the browser's own; refusing it saves nothing.
