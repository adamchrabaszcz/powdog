// The Worker (#64, ADR 0002, 0012): serves the public landing page at / (#259, ADR 0019), each signed-in
// user their picks from the latest shared run, as JSON and as the phone page at /app (#150) with a page per spot (#230), lets them set
// their home base, turn their notifications on, hide the welcome card and star their spots from that page (#170, #172, #224, #268, ADR 0015), takes the collector's signed runs (#75),
// starts the collector (#87) and watches for missed runs (#77).

import catalogue from '../../config/spots.json' with { type: 'json' };
import { parseHomeBase } from '../core/drive.ts';
import { parseFavouriteChange } from '../core/favourites.ts';
import { TOP_PICKS, latestView } from '../core/serve.ts';
import { mergeSettings, parseSettingsChange } from '../core/settings.ts';
import { spotView } from '../core/spot-view.ts';
import type { Catalogue } from '../core/spots.ts';
import type { AccessConfig, KeyLookup } from './access.ts';
import { type IdentityEnv, accessFor, identity, signedIn } from './identity.ts';
import { ingest } from './ingest.ts';
import { notificationStep, notificationsOf, parseStep } from './notifications.ts';
import { cloudflareStore } from './store.ts';
import { startCollector } from './start-collector.ts';
import { favouritesOf, saveSettings, setFavourite, setHome, settingsOf } from './users.ts';
import { watchRuns } from './watch.ts';
import { HOME_SCRIPT_HASH } from '../web/home-script.ts';
import { APP_PATH, renderLanding } from '../web/landing.ts';
import { renderNoRun, renderPage } from '../web/render.ts';
import { renderSpotNotFound, renderSpotPage } from '../web/spot-page.ts';
import { sendAvalancheAlerts, sendPickAlerts, sendPlanAheadAlerts, sendSnowAlerts } from './alerts.ts';

export interface Env extends IdentityEnv {
  POWDOG: KVNamespace;
  /** The collector's signing key, a Worker secret (#75); unset until the owner adds it. */
  INGEST_KEY?: string;
  /** The owner's private ntfy topic for the missed-run alert, a Worker secret (#77). */
  NTFY_TOPIC?: string;
  /** The repository whose collect workflow the cron starts, `owner/name` (#87); a var in wrangler.jsonc. */
  COLLECT_REPO?: string;
  /** A fine-grained GitHub token, that repository only, Actions read and write; a Worker secret (#87). */
  GITHUB_DISPATCH_TOKEN?: string;
}

/** A spot's page (#230): one pattern, its id the last part of the path. */
const SPOT_PAGE = '/app/spot/<id>';
const SPOT_PATH = /^\/app\/spot\/([^/]+)$/;

const ROUTES = [
  'GET /',
  'GET /app',
  `GET ${SPOT_PAGE}`,
  'GET /api/latest.json',
  'PUT /api/me/home',
  'PUT /api/me/notifications',
  'PUT /api/me/settings',
  'PUT /api/me/favourites',
  'POST /api/ingest',
];

const { spots } = catalogue as Catalogue;

/** Whether an id is a catalogue spot: a favourite is only ever one (#268). */
const isCatalogueSpot = (id: string) => spots.some((s) => s.id === id);

/** The user's favourites that are catalogue spots (#268): one query, an id no longer in the catalogue left out. */
const catalogueFavourites = async (db: D1Database, userId: string) => (await favouritesOf(db, userId)).filter(isCatalogueSpot);

/** The catalogue spot a spot page's path names, or null: an id from the URL is only ever matched against the catalogue. */
function spotOf(encoded: string): Catalogue['spots'][number] | null {
  let id: string;
  try {
    id = decodeURIComponent(encoded);
  } catch {
    return null;
  }
  return spots.find((s) => s.id === id) ?? null;
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    // Personal: never cached by Cloudflare or a browser cache shared with others.
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, no-store' },
  });

/**
 * The phone page's headers (#150): personal like the JSON, so never cached. The policy lets in one script,
 * the home script by its hash, sending only to its own address (ADR 0015), and the page's own inline styles,
 * images and the manifest from its own address only (the brand files, #156); no form posts, no one may
 * frame it. Only the page itself may ask for the phone's location. The landing page (#259) has the same.
 */
const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, no-store',
  'content-security-policy': `default-src 'none'; script-src ${HOME_SCRIPT_HASH}; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
  'permissions-policy': 'geolocation=(self)',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

const page = (status: number, html: string) => new Response(html, { status, headers: PAGE_HEADERS });

/** A signed-in person at `/` goes straight to the app (#259): old home-screen icons and a typed address too. */
const toApp = () => new Response(null, { status: 302, headers: { ...PAGE_HEADERS, location: APP_PATH } });

/**
 * A write to the user's own settings comes from the page itself, as JSON (ADR 0015): its Origin must be
 * this Worker's own (a missing one too is refused) and its media type `application/json`. With no CORS
 * answer, another site's request fails its preflight; this check is the gate if one gets here anyway.
 * The refusal names the problem, never a value.
 */
export function sameOriginJson(request: Request): { status: number; error: string } | null {
  if (request.headers.get('origin') !== new URL(request.url).origin) return { status: 403, error: 'send changes from the page itself (Origin)' };
  const mediaType = (request.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
  if (mediaType !== 'application/json') return { status: 415, error: 'send changes as application/json' };
  return null;
}

/** The Worker, with its clock, Access keys and outgoing fetch (ntfy) passed in so tests can fake them. */
export function worker(deps: { now?: () => number; keys?: (cfg: AccessConfig) => KeyLookup; fetch?: typeof fetch } = {}) {
  const now = deps.now ?? (() => Date.now());
  const fetchFn = deps.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  // One key cache for the token and the cookie.
  const access = accessFor(deps.keys ? { now, keys: deps.keys } : { now });
  const getUser = identity({ now, access });
  const isSignedIn = signedIn({ now, access });

  return {
    async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
      const { pathname } = new URL(request.url);
      const spotPath = SPOT_PATH.exec(pathname);
      const path = spotPath ? SPOT_PAGE : pathname;
      const route = `${request.method} ${path}`;
      if (!ROUTES.some((r) => r.endsWith(` ${path}`))) return reply(404, { error: 'not found' });
      if (!ROUTES.includes(route)) return reply(405, { error: 'method not allowed' });

      // Outside Access (ADR 0019): the landing page, public; the cookie only sends a signed-in person on to the
      // app. Nothing read from D1 or KV, no user created.
      if (route === 'GET /') return (await isSignedIn(request, env)) ? toApp() : page(200, renderLanding());

      // Outside Access (ADR 0012): the signature is the gate, checked in ingest().
      if (route === 'POST /api/ingest') {
        const store = cloudflareStore(env.DB, env.POWDOG, now);
        const { status, body } = await ingest(request, env.INGEST_KEY, store, now());
        // A new run: each user's snowfall heads-ups (#84), then pick alerts (#83). A replay or an older run
        // sends nothing. The reply
        // depends only on the store: alerts go out after it where the runtime allows (waitUntil), and a
        // failure there is logged, never turned into a failed collector run.
        if ('result' in body && body.result === 'stored') {
          const alerts = store
            .latest()
            .then(async (run) => {
              if (!run) return;
              // Safety first (#187): a rising avalanche danger goes out before any good news.
              await sendAvalancheAlerts(env.DB, env.POWDOG, run, now(), fetchFn);
              await sendSnowAlerts(env.DB, env.POWDOG, run, now(), fetchFn);
              await sendPickAlerts(env.DB, env.POWDOG, run, now(), fetchFn);
              await sendPlanAheadAlerts(env.DB, env.POWDOG, run, now(), fetchFn);
            })
            .catch((e: unknown) => console.warn(`alerts failed: ${e instanceof Error ? e.message : String(e)}`));
          if (ctx) ctx.waitUntil(alerts);
          else await alerts;
        }
        return reply(status, body);
      }

      const caller = await getUser(request, env);
      if (!caller) return reply(403, { error: 'sign in through Cloudflare Access' });
      const { user } = caller;
      // A service token only reads, on every route present and future: changing anything needs the
      // person's own sign-in.
      if (caller.via !== 'browser' && request.method !== 'GET') return reply(403, { error: 'a service token can only read' });
      if (request.method !== 'GET' && pathname.startsWith('/api/me/')) {
        const refused = sameOriginJson(request);
        if (refused) return reply(refused.status, { error: refused.error });
      }

      if (route === 'PUT /api/me/home') {
        const home = parseHomeBase(await request.json().catch(() => null));
        if (!home) return reply(400, { error: 'send {"lat": number, "lon": number}' });
        return reply(200, { home: await setHome(env.DB, user.id, home) });
      }

      if (route === 'PUT /api/me/notifications') {
        const step = parseStep(await request.json().catch(() => null));
        if (!step) return reply(400, { error: 'send {"step": "start" | "test" | "confirm" | "off"}' });
        const { status, body } = await notificationStep(env.DB, env.POWDOG, user.id, step, fetchFn);
        return reply(status, body);
      }

      if (route === 'PUT /api/me/settings') {
        const change = parseSettingsChange(await request.json().catch(() => null));
        if ('error' in change) return reply(400, { error: change.error });
        const settings = mergeSettings(await settingsOf(env.DB, user.id), change);
        await saveSettings(env.DB, user.id, settings);
        return reply(200, { settings });
      }

      if (route === 'PUT /api/me/favourites') {
        const change = parseFavouriteChange(await request.json().catch(() => null));
        if (!change) return reply(400, { error: 'send {"spotId": string, "favourite": boolean}' });
        // Never the value back: it came from the request.
        if (!isCatalogueSpot(change.spotId)) return reply(400, { error: 'spotId is not a catalogue spot' });
        await setFavourite(env.DB, user.id, change.spotId, change.favourite);
        return reply(200, { favourites: await catalogueFavourites(env.DB, user.id) });
      }

      // A spot's page (#230): a catalogue spot only, else 404 before anything is read.
      const spot = spotPath ? spotOf(spotPath[1]!) : null;
      if (spotPath && !spot) return page(404, renderSpotNotFound());

      const run = await cloudflareStore(env.DB, env.POWDOG).latest();
      if (route === 'GET /app') {
        if (!run) return page(503, renderNoRun());
        // The notifications, settings and the catalogue's spots go to the page only, apart from the view: never into the JSON.
        const notifications = await notificationsOf(env.DB, env.POWDOG, user.id);
        const settings = await settingsOf(env.DB, user.id);
        const favourites = await catalogueFavourites(env.DB, user.id);
        return page(200, renderPage(latestView(run, { now: now(), home: user.home, spots, top: TOP_PICKS, favourites }), now(), notifications, settings, spots));
      }
      if (spot) {
        if (!run) return page(503, renderNoRun());
        // Whether its star is filled (#268).
        const favourites = new Set(await catalogueFavourites(env.DB, user.id));
        // Only ?from=fav is recognised (#276); anything else is More, and nothing from the address reaches the page.
        const back = new URL(request.url).searchParams.get('from') === 'fav' ? 'fav' : 'more';
        return page(200, renderSpotPage(spotView(run, spot, { now: now(), home: user.home, spots }), now(), favourites, back));
      }
      if (!run) return reply(503, { error: 'no run stored yet' });
      // The favourites (#268) go into the JSON too, for the menu bar's section: personal, as the whole view is.
      const favourites = await catalogueFavourites(env.DB, user.id);
      return reply(200, latestView(run, { now: now(), home: user.home, spots, top: TOP_PICKS, favourites }));
    },

    /**
     * The hourly cron (wrangler.jsonc): at the collect hours it starts the collector (#87, ADR 0013), then
     * the missed-run watch (#77). A failed start is only logged, so the watch always runs.
     */
    async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
      await startCollector(fetchFn, env.COLLECT_REPO, env.GITHUB_DISPATCH_TOKEN, now());
      await watchRuns(env.POWDOG, env.NTFY_TOPIC, now(), fetchFn);
    },
  };
}

export default worker();
