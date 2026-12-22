# 0019. A public landing page at /, the app at /app

- Status: Accepted
- Date: 2026-12-15
- Changed: 2026-12-22, who may sign in is decided in [0020](0020-who-may-sign-in.md): ask at `/ask`, the admin accepts (#270)

## Context
Everything at `powdog.app` sat behind one Cloudflare Access application covering the whole host (ADR 0009, 0012): someone given the link saw only Access's email form, with no idea what powdog is (#259). The goal is a wider audience later, mostly on phones, so `/` should explain powdog and how to set it up without a login, and the app move to `/app`. Existing home-screen icons and a typed `powdog.app` must still open the app for someone signed in.

Options for keeping `/` public:
- **A Bypass Access application on `/`:** Access matches an application's path as a prefix, so a Bypass on `/` could cover the whole host and open the app with it. Too easy to get wrong for the one route that must stay closed.
- **Narrow the main Access application to `/app` and `/api`:** `/` is simply outside Access, and nothing else needs a rule of its own.

## Decision
- **Access covers `/app` and `/api`** on the app's own host (the main application's paths `app` and `api`), and the workers.dev host entirely. `/`, `/brand/*` and unknown paths are outside Access: `/brand/*` (the brand files) no longer needs its own Bypass application. `/api/ingest` keeps its Bypass; its signature is its gate (ADR 0012).
- **The Worker is the gate on every route except `/` and `/api/ingest`:** it checks Access's signed token itself, as before, so a request that reaches `/app` or `/api` without passing Access still gets nothing.
- **`/` is the landing page,** public and the same for everyone: fixed words and a sample card drawn from made-up data, no run read, no script, never cached (`private, no-store`).
- **A signed-in person at `/` goes to `/app`** (302): the Worker reads Access's login cookie (`CF_Authorization`) and verifies it exactly as the header token (`accessIdentity`: signature with the team's cached keys, audience, issuer, expiry, not before). Only a person's token (an email) counts, never a service token. No user is looked up or created and nothing is read from D1 or KV; anything that fails, the keys' fetch too, shows the landing page.
- **The web app manifest** starts at `/app`; its scope stays `/`.
- **Release order:** deploy first (the app answers at `/app`, `/` shows the landing page or redirects), then narrow the Access application to `app` and `api` in the dashboard. Until then `/` stays behind Access and works as a redirect for anyone signed in.
- **Who may sign in** stays as it is: opening sign-ups to others is its own decision (#260), taken in [0020](0020-who-may-sign-in.md).

## Consequences
- Anyone can read `/` and the brand files; nothing personal is on them.
- A new route that must be private goes under `/app` or `/api`, or Access doesn't cover it: the Worker's own check still refuses it, but Access's login page won't show.
- The cookie check is the token check: a change to how tokens are verified changes both.
