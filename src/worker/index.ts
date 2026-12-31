// The Worker (#64, ADR 0002, 0012): serves the public landing page at / (#259, ADR 0019), each signed-in
// user their picks from the latest shared run, as JSON and as the phone page at /app (#150) with a page per spot (#230), lets them set
// their home base, turn their notifications on, hide the welcome card and star their spots from that page (#170, #172, #224, #268, ADR 0015), takes the collector's signed runs (#75),
// starts the collector (#87) and watches for missed runs (#77). Anyone may ask for access at /ask; the admin
// accepts or turns requests down at /app/requests (#270, ADR 0020). A signed-in user suggests a spot, filed as a
// "Spot request" issue by the GitHub App powdog-suggest (#274, ADR 0023). A signed-in user marks a tours loop
// ridden or reports a problem with it, which the admin is told of and closes (#365, ADR 0026).

import catalogue from '../../config/spots.json' with { type: 'json' };
import toursBuilds from '../../config/tours-builds.json' with { type: 'json' };
import toursNames from '../../config/tours-names.json' with { type: 'json' };
import { type AskOutcome, decideAsk, normaliseEmail, parseDecision } from '../core/access-request.ts';
import { parseHomeBase } from '../core/drive.ts';
import { parseFavouriteChange } from '../core/favourites.ts';
import { issueUrl, repoOf } from '../core/github-app.ts';
import { TOP_PICKS, latestView } from '../core/serve.ts';
import { mergeSettings, parseSettingsChange } from '../core/settings.ts';
import { spotView } from '../core/spot-view.ts';
import type { Catalogue } from '../core/spots.ts';
import { type ToursBuilds, liveBuild } from '../core/tours-builds.ts';
import { type ToursNames, namesOf } from '../core/tours-names.ts';
import type { AccessConfig, KeyLookup } from './access.ts';
import { type AccessGroupConfig, addToAccessGroup } from './access-group.ts';
import { withLock } from './access-lock.ts';
import { addRequest, deleteRequest, getRequest, isUser, isWaiting, listRequests, requestsLastHour, userCount, waitingRequests } from './access-requests.ts';
import { type Caller, type IdentityEnv, accessFor, identity, signedIn } from './identity.ts';
import { ingest } from './ingest.ts';
import { doneReport, listReports, problemMessage, readMarks, saveMark, unmark } from './loop-feedback.ts';
import { notificationStep, notificationsOf, parseStep } from './notifications.ts';
import { notify } from './notify.ts';
import { verifyTurnstile } from './turnstile.ts';
import { cloudflareStore } from './store.ts';
import { startCollector } from './start-collector.ts';
import { NOT_OPEN, type SuggestEnv, searchSpots, suggestConfig, suggestSpot } from './suggest.ts';
import { suggestionsOf } from './spot-suggestions.ts';
import { favouritesOf, saveSettings, setFavourite, setHome, settingsOf } from './users.ts';
import { watchRuns } from './watch.ts';
import { ASK_PATH, ASK_QUERY, renderAskPage } from '../web/ask-page.ts';
import { HOME_SCRIPT_HASH } from '../web/home-script.ts';
import { APP_PATH, renderLanding } from '../web/landing.ts';
import { renderNoRun, renderPage } from '../web/render.ts';
import { REQUESTS_PATH, renderRequestsPage } from '../web/requests-page.ts';
import { backTo, renderSpotNotFound, renderSpotPage } from '../web/spot-page.ts';
import { TOURS_MAP_PATH, TOURS_MAP_SCRIPT } from '../web/tours-map-script.ts';
import { sendAvalancheAlerts, sendPickAlerts, sendPlanAheadAlerts, sendSnowAlerts } from './alerts.ts';

export interface Env extends IdentityEnv, SuggestEnv {
  POWDOG: KVNamespace;
  /** The collector's signing key, a Worker secret (#75); unset until the owner adds it. */
  INGEST_KEY?: string;
  /** The owner's private ntfy topic for the missed-run alert, a Worker secret (#77). */
  NTFY_TOPIC?: string;
  /** The repository whose collect workflow the cron starts, `owner/name` (#87); a var in wrangler.jsonc. */
  COLLECT_REPO?: string;
  /** A fine-grained GitHub token, that repository only, Actions read and write; a Worker secret (#87). */
  GITHUB_DISPATCH_TOKEN?: string;
  /** The ask page's Turnstile widget (#270), a var in wrangler.jsonc; public, the page carries it. */
  TURNSTILE_SITE_KEY?: string;
  /** That widget's secret, a Worker secret (#270). */
  TURNSTILE_SECRET?: string;
  /** Who decides on requests (#270), a Worker secret: an email, never in the code. */
  ADMIN_EMAIL?: string;
  /** A Cloudflare API token for the Access group of accepted people (#270), a Worker secret. */
  ACCESS_API_TOKEN?: string;
  /** The account and the Access group accepting a request adds to (#270); vars in wrangler.jsonc. */
  ACCESS_ACCOUNT_ID?: string;
  ACCESS_GROUP_ID?: string;
  /** The served files (wrangler.jsonc "assets"): the brand files, which Cloudflare serves before the Worker (#156). */
  ASSETS?: Fetcher;
  /** The tours builds, R2 bucket powdog-tours (#353, ADR 0025): each spot's file at the key its manifest entry names. */
  TOURS?: R2Bucket;
}

/** A spot's page (#230): one pattern, its id the last part of the path. */
const SPOT_PAGE = '/app/spot/<id>';
const SPOT_PATH = /^\/app\/spot\/([^/]+)$/;
/** A spot's tours file (#337, ADR 0024): built by the tours Action, kept in R2 (ADR 0025), signed-in users only. */
const TOURS_FILE = '/app/tours/<id>.json';
const TOURS_PATH = /^\/app\/tours\/([a-z0-9]+(?:-[a-z0-9]+)*)\.json$/;

const ROUTES = [
  'GET /',
  `GET ${ASK_PATH}`,
  `POST ${ASK_PATH}`,
  'GET /app',
  `GET ${SPOT_PAGE}`,
  `GET ${TOURS_FILE}`,
  `GET ${TOURS_MAP_PATH}`,
  `GET ${REQUESTS_PATH}`,
  'GET /api/latest.json',
  'PUT /api/me/home',
  'PUT /api/me/notifications',
  'PUT /api/me/settings',
  'PUT /api/me/favourites',
  'GET /api/me/spot-search',
  'POST /api/me/spot-suggestions',
  'GET /api/me/loop-marks',
  'PUT /api/me/loop-marks',
  'DELETE /api/me/loop-marks',
  'PUT /api/admin/requests',
  'GET /api/admin/loop-reports',
  'PUT /api/admin/loop-reports',
  'POST /api/ingest',
];

/** The lock accepts take, one at a time (#270, ADR 0020). */
const ACCESS_GROUP_LOCK = 'access-group';

/** The admin's routes (#270, #365): the admin only, anyone else a 404 as for a page that isn't there. */
const ADMIN_ROUTES = [`GET ${REQUESTS_PATH}`, 'PUT /api/admin/requests', 'GET /api/admin/loop-reports', 'PUT /api/admin/loop-reports'];

const { spots } = catalogue as Catalogue;

/** Each spot's live tours build (config/tours-builds.json, #353), bundled: a merged manifest is live after a deploy. */
const TOURS_BUILDS = toursBuilds as ToursBuilds;

/**
 * The live build's loop names (config/tours-names.json, written with the manifest, #443), bundled: a mark is taken
 * only for one of these loops, and the admin told which reported loops are gone (#365). A bad file is null: no mark
 * taken, nothing said about gone loops.
 */
const TOURS_NAMES = namesOf(toursNames);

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

/** The tours map's tile services (#338, ADR 0024): OpenFreeMap (style, tiles, glyphs, sprites), OpenTopoMap, AWS terrain. */
const MAP_HOSTS = 'https://tiles.openfreemap.org https://a.tile.opentopomap.org https://b.tile.opentopomap.org https://c.tile.opentopomap.org https://s3.amazonaws.com/elevation-tiles-prod/';

/**
 * A spot's page's headers (#338): as `PAGE_HEADERS`, opened for its tours map only. Scripts from its own address
 * too (the map's module and MapLibre's copy in /vendor/), MapLibre's stylesheet, the three tile services for fetches
 * and images (with `data:` and `blob:`, which MapLibre decodes images from) and MapLibre's workers.
 */
const SPOT_HEADERS = {
  ...PAGE_HEADERS,
  'content-security-policy': `default-src 'none'; script-src 'self' ${HOME_SCRIPT_HASH}; connect-src 'self' ${MAP_HOSTS}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${MAP_HOSTS}; worker-src 'self' blob:; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
};

const spotPage = (status: number, html: string) => new Response(html, { status, headers: SPOT_HEADERS });

/** The tours map's module (#338): behind the sign-in, the same for everyone, so a browser may keep it an hour. */
const toursMapScript = () =>
  new Response(TOURS_MAP_SCRIPT, {
    status: 200,
    headers: { 'content-type': 'application/javascript; charset=utf-8', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' },
  });

/** A signed-in person at `/` goes straight to the app (#259): old home-screen icons and a typed address too. */
const toApp = () => new Response(null, { status: 302, headers: { ...PAGE_HEADERS, location: APP_PATH } });

/** Turnstile's host: its widget's script and frame (#270). */
const TURNSTILE = 'https://challenges.cloudflare.com';

/**
 * The ask page's headers (#270, ADR 0020): as `PAGE_HEADERS`, but its one script and frame are Turnstile's, its
 * form posts only to itself, and it never asks for the location. `same-origin`, not `no-referrer`: with
 * `no-referrer` a browser sends `Origin: null` on a form post, and the Worker's Origin check would refuse every
 * one; `same-origin` sends the real Origin to itself and no referrer to anyone else.
 */
const ASK_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'private, no-store',
  'content-security-policy': `default-src 'none'; script-src ${TURNSTILE}; frame-src ${TURNSTILE}; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`,
  'permissions-policy': 'geolocation=()',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};

const askPage = (status: number, html: string) => new Response(html, { status, headers: ASK_HEADERS });

/** The form's answer (#270): back to the page, which shows the answer's fixed line. */
const toAsk = (outcome: AskOutcome) => new Response(null, { status: 303, headers: { ...ASK_HEADERS, location: `${ASK_PATH}?${ASK_QUERY[outcome]}` } });

/** The answer the address asks the page to show: only the fixed values, nothing of the address written into it. */
const outcomeOf = (url: URL) => (Object.keys(ASK_QUERY) as AskOutcome[]).find((o) => url.searchParams.has(ASK_QUERY[o]));

/** Asking is open once the widget, its secret and the admin are set (#270); until then the page says so. */
const askConfig = (env: Env) =>
  env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET && env.ADMIN_EMAIL ? { siteKey: env.TURNSTILE_SITE_KEY, secret: env.TURNSTILE_SECRET, admin: env.ADMIN_EMAIL.trim().toLowerCase() } : null;

/** The admin (#270): a person signed in through the browser with `ADMIN_EMAIL`; never a service token, nobody when unset. */
const isAdmin = (caller: Caller, env: Env) => caller.via === 'browser' && !!env.ADMIN_EMAIL && caller.user.email.toLowerCase() === env.ADMIN_EMAIL.trim().toLowerCase();

/** The Access group accepting adds to (#270), or null until all three are set. */
const accessGroupConfig = (env: Env): AccessGroupConfig | null =>
  env.ACCESS_ACCOUNT_ID && env.ACCESS_GROUP_ID && env.ACCESS_API_TOKEN ? { accountId: env.ACCESS_ACCOUNT_ID, groupId: env.ACCESS_GROUP_ID, token: env.ACCESS_API_TOKEN } : null;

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

/**
 * A spot's tours file (#337, ADR 0024), for a signed-in caller only: the build its manifest entry names, read from
 * R2 (#353, ADR 0025). No served file sits at /app/tours/ (docs/.assetsignore), so every such request reaches the
 * Worker and the sign-in is checked here as on every /app route. A catalogue spot without a build yet, or whose
 * build is missing from the bucket (logged), is a 404 saying so; no bucket binding (a copy without it) is a 503.
 */
export async function toursFile(id: string, env: Pick<Env, 'TOURS'>, builds: ToursBuilds): Promise<Response> {
  if (!isCatalogueSpot(id)) return reply(404, { error: 'not found' });
  if (!env.TOURS) return reply(503, { error: 'no tours store here' });
  const build = liveBuild(builds, id);
  const object = build ? await env.TOURS.get(build.key) : null;
  if (build && !object) console.warn(`tours: ${build.key} is in the manifest but not in the bucket`);
  if (!object) return reply(404, { error: 'no tours file for this spot yet' });
  return new Response(object.body, {
    status: 200,
    // Private: behind the sign-in, never in a shared cache; an hour, as a spot's build changes only with a deploy.
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' },
  });
}

/**
 * The Worker, with its clock, Access keys, outgoing fetch (ntfy), the wait between lock tries, the tours manifest and
 * the loops' names passed in so tests can fake them.
 */
export function worker(
  deps: {
    now?: () => number;
    keys?: (cfg: AccessConfig) => KeyLookup;
    fetch?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    toursBuilds?: ToursBuilds;
    toursNames?: ToursNames | null;
  } = {},
) {
  const now = deps.now ?? (() => Date.now());
  const builds = deps.toursBuilds ?? TOURS_BUILDS;
  const names = deps.toursNames === undefined ? TOURS_NAMES : deps.toursNames;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const fetchFn = deps.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  // One key cache for the token and the cookie.
  const access = accessFor(deps.keys ? { now, keys: deps.keys } : { now });
  const getUser = identity({ now, access });
  const isSignedIn = signedIn({ now, access });

  /**
   * A request for access (#270, ADR 0020), outside Access: the Worker's own Origin (403), the config (503), then
   * Turnstile, the email's shape, whether it's known and the limits, decided in core. Answered by a 303 to the
   * page's fixed line, the same for a new, waiting or known email. Only a new one is stored, and the admin told
   * by ntfy without it: after the answer where the runtime allows (waitUntil), a failure only logged, no value.
   */
  async function ask(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const { origin } = new URL(request.url);
    if (request.headers.get('origin') !== origin) return reply(403, { error: 'send the form from the ask page itself (Origin)' });
    const cfg = askConfig(env);
    if (!cfg) return askPage(503, renderAskPage({ open: false }));
    const form = await request.formData().catch(() => null);
    const field = (name: string) => {
      const value = form?.get(name);
      return typeof value === 'string' ? value : null;
    };
    const human = await verifyTurnstile(fetchFn, cfg.secret, field('cf-turnstile-response'));
    const email = human ? normaliseEmail(field('email')) : null;
    const db = env.DB;
    const facts =
      human && email
        ? {
            known: email === cfg.admin || (await isUser(db, email)) || (await isWaiting(db, email)),
            lastHour: await requestsLastHour(db, now()),
            waiting: await waitingRequests(db),
          }
        : { known: false, lastHour: 0, waiting: 0 };
    const { outcome, store } = decideAsk({ human, emailOk: email !== null, ...facts });
    if (store && email && (await addRequest(db, email, now())) && env.NTFY_TOPIC) {
      const topic = env.NTFY_TOPIC;
      const told = waitingRequests(db)
        .then((n) => notify(fetchFn, topic, { title: 'Someone asked for access', message: `${n} waiting`, click: `${origin}${REQUESTS_PATH}` }))
        .catch(() => console.warn('access request: ntfy failed'));
      if (ctx) ctx.waitUntil(told);
      else await told;
    }
    return toAsk(outcome);
  }

  /**
   * The admin's decision on a request (#270): accept adds its email to the Access group first and only then
   * deletes the row, so a failure keeps it to try again; decline deletes it. The answer carries the accepted
   * email, from D1, for the page's mailto link; nothing from the request.
   */
  async function decide(request: Request, env: Env): Promise<Response> {
    const d = parseDecision(await request.json().catch(() => null));
    if (!d) return reply(400, { error: 'send {"id": string, "decision": "accept" | "decline"}' });
    const found = await getRequest(env.DB, d.id);
    if (!found) return reply(404, { error: 'no such request' });
    if (d.decision === 'decline') {
      await deleteRequest(env.DB, found.id);
      return reply(200, { decided: 'decline' });
    }
    const cfg = accessGroupConfig(env);
    if (!cfg) return reply(503, { error: "the Access group isn't set up: the request is kept" });
    try {
      // One accept at a time (ADR 0020): two reading the group at once would each write it back without the other's email.
      const done = await withLock(
        env.DB,
        ACCESS_GROUP_LOCK,
        async () => {
          await addToAccessGroup(fetchFn, cfg, found.email);
          await deleteRequest(env.DB, found.id);
        },
        { now, sleep },
      );
      if (!done.locked) return reply(503, { error: 'another accept is running: try again' });
    } catch (e) {
      // Its messages name the step and the status only, never the token or the email.
      console.warn(`access request: ${e instanceof Error ? e.message : 'Access group failed'}`);
      return reply(502, { error: "couldn't add them to the Access group: the request is kept" });
    }
    return reply(200, { decided: 'accept', email: found.email });
  }

  return {
    async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
      const url = new URL(request.url);
      const { pathname } = url;
      const spotPath = SPOT_PATH.exec(pathname);
      const toursPath = TOURS_PATH.exec(pathname);
      const path = spotPath ? SPOT_PAGE : toursPath ? TOURS_FILE : pathname;
      const route = `${request.method} ${path}`;
      if (!ROUTES.some((r) => r.endsWith(` ${path}`))) return reply(404, { error: 'not found' });
      if (!ROUTES.includes(route)) return reply(405, { error: 'method not allowed' });

      // Outside Access (ADR 0019): the landing page, public; the cookie only sends a signed-in person on to the
      // app. Nothing read from D1 or KV, no user created.
      if (route === 'GET /') return (await isSignedIn(request, env)) ? toApp() : page(200, renderLanding());

      // Outside Access (ADR 0020): anyone may ask for access; the Origin, Turnstile and the limits are the gate.
      if (route === `GET ${ASK_PATH}`) {
        const cfg = askConfig(env);
        return askPage(200, renderAskPage(cfg ? { open: true, siteKey: cfg.siteKey, outcome: outcomeOf(url) } : { open: false }));
      }
      if (route === `POST ${ASK_PATH}`) return ask(request, env, ctx);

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
      // The admin's routes (#270) don't exist for anyone else: a 404, before any other answer could tell them apart.
      const admin = isAdmin(caller, env);
      if (ADMIN_ROUTES.includes(route) && !admin) return request.method === 'GET' ? page(404, renderSpotNotFound()) : reply(404, { error: 'not found' });
      // A service token only reads, on every route present and future: changing anything needs the
      // person's own sign-in.
      if (caller.via !== 'browser' && request.method !== 'GET') return reply(403, { error: 'a service token can only read' });
      if (request.method !== 'GET' && (pathname.startsWith('/api/me/') || pathname.startsWith('/api/admin/'))) {
        const refused = sameOriginJson(request);
        if (refused) return reply(refused.status, { error: refused.error });
      }

      if (route === `GET ${TOURS_FILE}`) return toursFile(toursPath![1]!, env, builds);
      if (route === `GET ${TOURS_MAP_PATH}`) return toursMapScript();

      if (route === 'PUT /api/admin/requests') return decide(request, env);
      if (route === `GET ${REQUESTS_PATH}`) return page(200, renderRequestsPage(await listRequests(env.DB), await userCount(env.DB), await listReports(env.DB, spots, names)));

      // Feedback on tours loops (#365, ADR 0026): the admin's open problems and Done.
      if (route === 'GET /api/admin/loop-reports') return reply(200, { reports: await listReports(env.DB, spots, names) });
      if (route === 'PUT /api/admin/loop-reports') {
        const { status, body } = await doneReport(env.DB, await request.json().catch(() => null), now());
        return reply(status, body);
      }

      // A user's marks on a spot's loops: the writes are already past the browser and same-origin JSON checks above.
      if (route === 'GET /api/me/loop-marks') {
        const { status, body } = await readMarks(env.DB, user.id, url, spots);
        return reply(status, body);
      }
      if (route === 'DELETE /api/me/loop-marks') {
        const { status, body } = await unmark(env.DB, user.id, await request.json().catch(() => null), spots);
        return reply(status, body);
      }
      if (route === 'PUT /api/me/loop-marks') {
        const { status, body, notice } = await saveMark({ now: now() }, env.DB, user.id, await request.json().catch(() => null), spots, names);
        // A problem: the admin told by ntfy, once, without the note or the user; after the answer where the runtime
        // allows (waitUntil), a failure only logged, no value.
        if (notice && env.NTFY_TOPIC) {
          const told = notify(fetchFn, env.NTFY_TOPIC, { ...problemMessage(notice), click: `${url.origin}${REQUESTS_PATH}` }).catch(() => console.warn('loop problem: ntfy failed'));
          if (ctx) ctx.waitUntil(told);
          else await told;
        }
        return reply(status, body);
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

      // Suggesting a spot (#274, ADR 0023): 503 until the App and the repository are set; the write is already past
      // the browser and same-origin JSON checks above.
      if (route === 'GET /api/me/spot-search' || route === 'POST /api/me/spot-suggestions') {
        const cfg = suggestConfig(env);
        if (!cfg) return reply(NOT_OPEN.status, NOT_OPEN.body);
        const { status, body } =
          route === 'GET /api/me/spot-search'
            ? await searchSpots(fetchFn, url, spots)
            : await suggestSpot({ fetch: fetchFn, now: now() }, env.DB, user.id, cfg, await request.json().catch(() => null));
        return reply(status, body);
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
        // The admin's waiting requests (#270): on More only, never in the JSON.
        const waiting = admin ? await waitingRequests(env.DB) : undefined;
        // The user's suggestions (#274): on More only, never in the JSON; each linked to its issue on GitHub.
        const repo = repoOf(env.COLLECT_REPO);
        const mine = (await suggestionsOf(env.DB, user.id)).map((s) => ({ ...s, url: repo ? issueUrl(repo, s.issue) : null }));
        const suggest = { open: suggestConfig(env) !== null, mine };
        return page(200, renderPage(latestView(run, { now: now(), home: user.home, spots, top: TOP_PICKS, favourites }), now(), notifications, settings, spots, waiting, suggest));
      }
      if (spot) {
        if (!run) return page(503, renderNoRun());
        // Whether its star is filled (#268).
        const favourites = new Set(await catalogueFavourites(env.DB, user.id));
        // Only ?from=fav, best or a mode's name is recognised (#276, #375); anything else is More, and nothing from the address reaches the page.
        const back = backTo(new URL(request.url).searchParams.get('from'));
        // Its tours map (#338): the live build's loop count from the manifest; the file itself is never read here.
        const tours = { loops: liveBuild(builds, spot.id)?.loops ?? null, avalanche: spot.avalanche };
        return spotPage(200, renderSpotPage(spotView(run, spot, { now: now(), home: user.home, spots }), now(), favourites, back, tours));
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
