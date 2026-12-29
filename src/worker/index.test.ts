import { beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../core/store.fixture.ts';
import type { LatestView } from '../core/serve.ts';
import bundledBuilds from '../../config/tours-builds.json' with { type: 'json' };
import type { ToursBuilds } from '../core/tours-builds.ts';
import { CFG, testTeam } from './access-fixture.ts';
import { fakeAccessApi, fakeD1, fakeKV } from './fake-cloudflare.ts';
import { INSTALLATION_ID, ISSUE_NUMBER, fakeGitHub, testAppKey } from './fake-github.ts';
import { HOME_SCRIPT, HOME_SCRIPT_HASH } from '../web/home-script.ts';
import { TOURS_MAP_SCRIPT } from '../web/tours-map-script.ts';
import { type Env, worker } from './index.ts';
import { cloudflareStore } from './store.ts';

// The Worker's routes (#64) on a fake env: the real migration SQL, a made-up Access team.

const ORIGIN = 'https://powdog.example';
const RUN_AT = '2026-11-29T04:17:00.000Z';
const NOW = Date.parse(RUN_AT) + 3_600_000;
let team: Awaited<ReturnType<typeof testTeam>>;
beforeAll(async () => {
  team = await testTeam();
});

const setup = (now = NOW, extra: Partial<Env> = {}, toursBuilds?: ToursBuilds) => {
  const { d1, sqlite } = fakeD1();
  const kv = fakeKV();
  const env: Env = { POWDOG: kv, DB: d1, ACCESS_TEAM_DOMAIN: CFG.teamDomain, ACCESS_AUD: CFG.aud, ...extra };
  /** The topics ntfy was sent to (the test message, #172); nothing leaves the test. */
  const sent: string[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    sent.push((JSON.parse(init.body as string) as { topic: string }).topic);
    return new Response('{}');
  }) as unknown as typeof fetch;
  const w = worker({ now: () => now, keys: () => team.keyFor, fetch: fetchFn, ...(toursBuilds ? { toursBuilds } : {}) });
  /** A write sends the page's own Origin and JSON, as the home script does (ADR 0015); null leaves a header out. */
  const call = async (
    method: string,
    path: string,
    opts: { token?: string | null; body?: unknown; origin?: string | null; type?: string | null; cookie?: string } = {},
  ) => {
    const token = opts.token === undefined ? await team.token(now) : opts.token;
    const headers: Record<string, string> = token ? { 'Cf-Access-Jwt-Assertion': token } : {};
    if (opts.cookie !== undefined) headers['Cookie'] = opts.cookie;
    const write = method !== 'GET';
    const origin = opts.origin === undefined ? (write ? ORIGIN : null) : opts.origin;
    const type = opts.type === undefined ? (write ? 'application/json' : null) : opts.type;
    if (origin) headers['Origin'] = origin;
    if (type) headers['Content-Type'] = type;
    const body = opts.body === undefined ? null : JSON.stringify(opts.body);
    const res = await w.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body }), env);
    const text = await res.text();
    const json = (res.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(text) : {}) as Record<string, unknown>;
    return { status: res.status, cache: res.headers.get('cache-control'), json, text, headers: res.headers };
  };
  const users = () => sqlite.prepare('SELECT email, home_lat, home_lon FROM users').all();
  const store = (runAt = RUN_AT) => cloudflareStore(d1, env.POWDOG, () => now).store(run(runAt));
  /** Links a service token to the user with this email, as the owner does once (docs/menubar.md). */
  const link = (clientId: string, email = 'rider@example.com') =>
    sqlite
      .prepare("INSERT INTO service_tokens (client_id, user_id, label, created_at) SELECT ?, id, 'menu bar', '2026-11-30T00:00:00Z' FROM users WHERE email = ?")
      .run(clientId, email);
  const serviceToken = (clientId: string) => team.token(now, { email: undefined, common_name: clientId });
  const topic = () => (sqlite.prepare('SELECT ntfy_topic FROM users').get() as { ntfy_topic: string | null } | undefined)?.ntfy_topic ?? null;
  /** The settings column as stored; `set` writes it raw, as a test of what reading must survive. */
  const settings = {
    get: () => (sqlite.prepare('SELECT settings FROM users').get() as { settings: string | null } | undefined)?.settings ?? null,
    set: (raw: string | null) => sqlite.prepare('UPDATE users SET settings = ?').run(raw),
  };
  return { call, users, store, link, serviceToken, kv, sent, topic, settings };
};

describe('worker', () => {
  it('refuses a request without a valid Access token, and stores no user for it', async () => {
    const { call, users } = setup();
    expect((await call('GET', '/api/latest.json', { token: null })).status).toBe(403);
    expect((await call('GET', '/api/latest.json', { token: 'forged.token.here' })).status).toBe(403);
    expect(users()).toEqual([]);
  });

  it('serves the signed-in user the latest run as picks, never cached', async () => {
    const { call, store, users } = setup();
    expect((await call('GET', '/api/latest.json')).status).toBe(503); // nothing stored yet
    await store();
    const res = await call('GET', '/api/latest.json');
    expect(res).toMatchObject({ status: 200, cache: 'private, no-store' });
    const view = res.json as unknown as LatestView;
    expect(view).toMatchObject({ runAt: RUN_AT, ageHours: 1, outOfDate: false, homeBase: false, spotNames: { praded: 'Praděd' } });
    expect(Object.keys(view.modes)).toEqual(['lift', 'splitboard', 'dog', 'piste']);
    expect(users()).toEqual([{ email: 'rider@example.com', home_lat: null, home_lon: null }]); // created once…
    await call('GET', '/api/latest.json');
    expect(users()).toHaveLength(1); // …and found after
  });

  it('marks a run over 8 h old as out of date', async () => {
    const { call, store } = setup(Date.parse(RUN_AT) + 9 * 3_600_000);
    await store();
    expect((await call('GET', '/api/latest.json')).json).toMatchObject({ ageHours: 9, outOfDate: true });
  });

  it('saves the home base rounded to about 1 km, and uses it from the next request', async () => {
    const { call, store, users } = setup();
    await store();
    const res = await call('PUT', '/api/me/home', { body: { lat: 50.123456, lon: 15.987654 } });
    expect(res).toMatchObject({ status: 200, json: { home: { lat: 50.12, lon: 15.99 } } });
    expect(users()).toEqual([{ email: 'rider@example.com', home_lat: 50.12, home_lon: 15.99 }]);
    expect((await call('GET', '/api/latest.json')).json.homeBase).toBe(true);
  });

  it('refuses a home base that is not a place, and changes nothing', async () => {
    const { call, users } = setup();
    for (const body of [{ lat: 'x', lon: 15 }, { lat: 91, lon: 15 }, 'nope'])
      expect((await call('PUT', '/api/me/home', { body })).status).toBe(400);
    expect(users()).toEqual([{ email: 'rider@example.com', home_lat: null, home_lon: null }]);
  });

  it('saves only from the page itself: its own Origin, as JSON (ADR 0015)', async () => {
    const { call, users } = setup();
    const body = { lat: 51, lon: 17 };
    expect(await call('PUT', '/api/me/home', { body, origin: 'https://other.example' })).toMatchObject({ status: 403, json: { error: 'send changes from the page itself (Origin)' } });
    expect((await call('PUT', '/api/me/home', { body, origin: null })).status).toBe(403);
    expect(await call('PUT', '/api/me/home', { body, type: 'text/plain' })).toMatchObject({ status: 415, json: { error: 'send changes as application/json' } });
    expect((await call('PUT', '/api/me/home', { body, type: null })).status).toBe(415);
    expect(users()).toEqual([{ email: 'rider@example.com', home_lat: null, home_lon: null }]);
    // The media type counts, not its parameters.
    const res = await call('PUT', '/api/me/home', { body: { lat: 51.104, lon: 17.036 }, type: 'Application/JSON; charset=utf-8' });
    expect(res).toMatchObject({ status: 200, json: { home: { lat: 51.1, lon: 17.04 } } });
    expect(users()).toEqual([{ email: 'rider@example.com', home_lat: 51.1, home_lon: 17.04 }]);
    // No cross-site (CORS) answer, so another site's request fails its preflight.
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    expect((await call('OPTIONS', '/api/me/home', { origin: 'https://other.example' })).status).toBe(405);
  });

  it('serves the phone page (#150) at /app (#259) behind Access, never cached, with only the home script allowed (ADR 0015)', async () => {
    const { call, store } = setup();
    expect((await call('GET', '/app', { token: null })).status).toBe(403);
    const empty = await call('GET', '/app');
    expect(empty.status).toBe(503);
    expect(empty.text).toContain('No run stored yet');
    await store();
    const res = await call('GET', '/app');
    expect(res).toMatchObject({ status: 200, cache: 'private, no-store' });
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    // One script, by its hash, sending only home; images and the manifest only from its own address (the brand files, #156).
    expect(res.headers.get('content-security-policy')).toBe(
      `default-src 'none'; script-src ${HOME_SCRIPT_HASH}; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    );
    expect(res.headers.get('permissions-policy')).toBe('geolocation=(self)');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
    const scripts = [...res.text.matchAll(/<script>([^]*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    expect(scripts[0]![1]).toBe(HOME_SCRIPT);
    expect(res.text).not.toMatch(/<script[^>]/);
    expect(res.text).toMatch(/^<!doctype html>/);
    expect(res.text).toContain('Run Sun 05:17 · 1 h ago');
  });

  describe('a spot’s page at /app/spot/<id> (#230)', () => {
    it('serves a catalogue spot’s page to the signed-in user, as /app is served: never cached, the home script for its star (#268), its policy opened for the tours map only (#338)', async () => {
      const { call, store } = setup();
      await store();
      const [app, res] = [await call('GET', '/app'), await call('GET', '/app/spot/praded')];
      expect(res).toMatchObject({ status: 200, cache: 'private, no-store' });
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      // Scripts from its own address too (the map's module, MapLibre's copy), the three tile services, MapLibre's workers.
      const hosts = 'https://tiles.openfreemap.org https://a.tile.opentopomap.org https://b.tile.opentopomap.org https://c.tile.opentopomap.org https://s3.amazonaws.com/elevation-tiles-prod/';
      expect(res.headers.get('content-security-policy')).toBe(
        `default-src 'none'; script-src 'self' ${HOME_SCRIPT_HASH}; connect-src 'self' ${hosts}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: ${hosts}; worker-src 'self' blob:; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      );
      for (const header of ['permissions-policy', 'referrer-policy', 'x-content-type-options']) expect(res.headers.get(header), header).toBe(app.headers.get(header));
      expect(res.text).toMatch(/^<!doctype html>/);
      expect(res.text).toContain('<h1>Praděd</h1><button type="button" class="star" data-fav="praded" aria-pressed="false"');
      expect(res.text).toContain('<p class="muted">Jeseníky</p>');
      expect(res.text).toContain('Not scored in this run yet.'); // the fixture's run scores no spot
      expect([...res.text.matchAll(/<script>([^]*?)<\/script>/g)].map((m) => m[1])).toEqual([HOME_SCRIPT]);
      // The phone page links it from More, and every other catalogue spot.
      expect(app.text).toContain('<a href="/app/spot/praded">Praděd</a>');
      expect(app.text).toContain('<a href="/app/spot/hintertux">Hintertux Glacier</a>');
      // The catalogue stays out of the JSON view.
      expect((await call('GET', '/api/latest.json')).text).not.toContain('hintertux');
    });

    it('shows the tours map’s card from the manifest’s loop count, the file never read; a spot without a build says so (#338)', async () => {
      const read: string[] = [];
      const TOURS = { get: async (key: string) => (read.push(key), null) } as unknown as R2Bucket;
      const build = { run: '42', key: 'builds/42/praded.json', bytes: 28, sha256: '0'.repeat(64), osmDate: '2026-12-20T08:00:00Z', loops: 7 };
      const { call, store } = setup(NOW, { TOURS }, { spots: { praded: build } });
      await store();
      const res = await call('GET', '/app/spot/praded');
      expect(res.text).toContain('<h2 class="kicker"><span>Tours map</span><span>7 loops</span></h2>');
      expect(res.text).toContain('<script type="module" src="/app/tours-map.js"></script>');
      // The spot's own region goes to the map, for its loops' level.
      expect(res.text).toContain('"avalanche":{"feed":"CZ","region":"CZ-06"}');
      expect(read).toEqual([]);
      const none = await call('GET', '/app/spot/hintertux');
      expect(none.text).toContain('<p class="muted">No tours map for this spot yet.</p>');
      expect(none.text).not.toContain('/app/tours-map.js');
    });

    it('serves the tours map’s module behind the same sign-in, as JavaScript a browser may keep (#338)', async () => {
      const { call } = setup();
      expect((await call('GET', '/app/tours-map.js', { token: null })).status).toBe(403);
      expect((await call('PUT', '/app/tours-map.js')).status).toBe(405);
      const res = await call('GET', '/app/tours-map.js');
      expect(res).toMatchObject({ status: 200, cache: 'private, max-age=3600', text: TOURS_MAP_SCRIPT });
      expect(res.headers.get('content-type')).toBe('application/javascript; charset=utf-8');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    });

    it('goes back to Your spots only for ?from=fav, to More otherwise, and writes nothing of the query into the page (#276)', async () => {
      const { call, store } = setup();
      await store();
      const more = '<a class="back" href="/app#more">‹ More</a>';
      const fav = '<a class="back" href="/app#fav">‹ Your spots</a>';
      expect((await call('GET', '/app/spot/praded?from=fav')).text).toContain(fav);
      expect((await call('GET', '/app/spot/praded?from=fav')).text).not.toContain('‹ More');
      for (const query of ['', '?from=more', '?from=evil', '?from=', '?from=FAV', '?from=fav%22%3E%3Cscript%3E', '?x=fav']) {
        const text = (await call('GET', `/app/spot/praded${query}`)).text;
        expect(text, query).toContain(more);
        expect(text, query).not.toContain('Your spots');
        expect(text, query).not.toContain('evil');
      }
      expect((await call('GET', '/app/spot/praded?from=evil')).text).not.toContain('evil');
    });

    it('goes back to the mode screen or Best it was opened from, for those values only (#375)', async () => {
      const { call, store } = setup();
      await store();
      const back = (hash: string, label: string) => `<a class="back" href="/app#${hash}">‹ ${label}</a>`;
      for (const [from, hash, label] of [['splitboard', 'splitboard', 'Split'], ['lift', 'lift', 'Lift'], ['dog', 'dog', 'Dog'], ['piste', 'piste', 'Piste'], ['best', 'best', 'Best']]) {
        expect((await call('GET', `/app/spot/praded?from=${from}`)).text, from).toContain(back(hash!, label!));
      }
      for (const from of ['split', 'evil', 'Lift', 'splitboard%22']) {
        expect((await call('GET', `/app/spot/praded?from=${from}`)).text, from).toContain(back('more', 'More'));
      }
    });

    it('lets a linked service token read it', async () => {
      const { call, store, link, serviceToken } = setup();
      await store();
      await call('GET', '/app'); // creates the owner
      link('menubar.access');
      expect((await call('GET', '/app/spot/praded', { token: await serviceToken('menubar.access') })).status).toBe(200);
    });

    it('refuses it without a sign-in, answers 404 for an id not in the catalogue, 405 for another method, 503 without a run', async () => {
      const { call, store } = setup();
      expect((await call('GET', '/app/spot/praded', { token: null })).status).toBe(403);
      expect((await call('PUT', '/app/spot/praded', { token: null })).status).toBe(405);
      expect((await call('PUT', '/app/spot/praded')).status).toBe(405);
      const empty = await call('GET', '/app/spot/praded');
      expect(empty.status).toBe(503);
      expect(empty.text).toContain('No run stored yet');
      await store();
      for (const id of ['nowhere', '%3Cscript%3E', '%E0%A4%A', 'praded%2Fx']) {
        const res = await call('GET', `/app/spot/${id}`);
        expect(res.status, id).toBe(404);
        expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
        expect(res.text).toContain('<a class="back" href="/app#more">‹ More</a>');
        expect(res.text).not.toContain('<script');
      }
      // Not a spot's page: one part after /app/spot/, no more, no less.
      expect((await call('GET', '/app/spot/')).status).toBe(404);
      expect((await call('GET', '/app/spot/praded/more')).status).toBe(404);
    });
  });

  describe('a spot’s tours file at /app/tours/<id>.json (#337), from R2 by the manifest (#353)', () => {
    const build = (spot: string, run = '41') => ({ run, key: `builds/${run}/${spot}.json`, bytes: 28, sha256: '0'.repeat(64), osmDate: '2026-12-20T08:00:00Z', loops: 3 });
    /** The manifest: praded's live build is run 42's; pilsko's names a build the bucket doesn't hold. */
    const manifest = { spots: { praded: build('praded', '42'), pilsko: build('pilsko') } };
    /** The bucket: praded's builds of runs 41 and 42, nothing else; the keys asked for, in order. */
    const bucket = () => {
      const asked: string[] = [];
      const files: Record<string, string> = { 'builds/41/praded.json': '{"run":41}', 'builds/42/praded.json': '{"type":"FeatureCollection"}' };
      const tours = {
        get: async (key: string) => {
          asked.push(key);
          return key in files ? { body: new Response(files[key]).body } : null;
        },
      } as unknown as R2Bucket;
      return { tours, asked };
    };

    it('serves the spot’s live build to a signed-in caller, private, as JSON', async () => {
      const { tours, asked } = bucket();
      const { call } = setup(NOW, { TOURS: tours }, manifest);
      const res = await call('GET', '/app/tours/praded.json');
      expect(res.status).toBe(200);
      expect(res.json).toEqual({ type: 'FeatureCollection' });
      expect(res.cache).toBe('private, max-age=3600');
      expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(asked).toEqual(['builds/42/praded.json']);
    });

    it('answers 404 “no tours file yet” for a spot without a build, and for one whose build is missing from the bucket, logged', async () => {
      const { tours, asked } = bucket();
      const { call } = setup(NOW, { TOURS: tours }, manifest);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      for (const p of ['/app/tours/hintertux.json', '/app/tours/pilsko.json']) {
        const res = await call('GET', p);
        expect(res.status, p).toBe(404);
        expect(res.json, p).toEqual({ error: 'no tours file for this spot yet' });
      }
      expect(asked).toEqual(['builds/41/pilsko.json']);
      expect(warn.mock.calls).toEqual([['tours: builds/41/pilsko.json is in the manifest but not in the bucket']]);
      warn.mockRestore();
    });

    it('refuses it without a sign-in, 404 for an id not in the catalogue, before the bucket is asked; 503 without the bucket', async () => {
      const { tours, asked } = bucket();
      const { call } = setup(NOW, { TOURS: tours }, { spots: { ...manifest.spots, nowhere: build('nowhere') } });
      expect((await call('GET', '/app/tours/praded.json', { token: null })).status).toBe(403);
      expect((await call('PUT', '/app/tours/praded.json')).status).toBe(405);
      for (const p of ['/app/tours/nowhere.json', '/app/tours/praded', '/app/tours/../spots.json', '/app/tours/Praded.json', '/app/tours/praded.json/x', '/app/tours/constructor.json'])
        expect((await call('GET', p)).status, p).toBe(404);
      expect(asked).toEqual([]);
      const none = await setup(NOW, {}, manifest).call('GET', '/app/tours/praded.json');
      expect(none.status).toBe(503);
      expect(none.json).toEqual({ error: 'no tours store here' });
    });

    it('reads the bundled manifest by default: a spot it names is read at that key, one it doesn’t name asks the bucket nothing', async () => {
      const bundled = (bundledBuilds as ToursBuilds).spots;
      for (const id of ['praded', 'szrenica', 'kitzsteinhorn']) {
        const { tours, asked } = bucket();
        await setup(NOW, { TOURS: tours }).call('GET', `/app/tours/${id}.json`);
        expect(asked).toEqual(bundled[id] ? [bundled[id]!.key] : []);
      }
    });
  });

  it('answers 404 for other paths and 405 for other methods, before any sign-in check', async () => {
    const { call } = setup();
    expect((await call('GET', '/nope', { token: null })).status).toBe(404);
    expect((await call('GET', '/app/', { token: null })).status).toBe(404);
    expect((await call('POST', '/', { token: null })).status).toBe(405);
    expect((await call('POST', '/app', { token: null })).status).toBe(405);
    expect((await call('POST', '/api/latest.json', { token: null })).status).toBe(405);
    // The ask page and the admin's routes (#270): known paths, their own methods only.
    expect((await call('PUT', '/ask', { token: null })).status).toBe(405);
    expect((await call('POST', '/app/requests', { token: null })).status).toBe(405);
    expect((await call('GET', '/api/admin/requests', { token: null })).status).toBe(405);
    expect((await call('GET', '/api/admin/other', { token: null })).status).toBe(404);
  });

  describe('the landing page at / (#259, ADR 0019)', () => {
    /** GET / with a raw Cookie header, as a browser outside Access sends it; null sends none. */
    const landing = async (cookie: string | null, w = setup()) => {
      const res = await w.call('GET', '/', { token: null, ...(cookie !== null && { cookie }) });
      return { ...res, location: res.headers.get('location') };
    };
    const cookieOf = (claims: Record<string, unknown> = {}) => team.token(NOW, claims);

    it('shows anyone without a login cookie the landing page: public HTML, never cached, no script, the button to /app', async () => {
      const res = await landing(null);
      expect(res).toMatchObject({ status: 200, cache: 'private, no-store', location: null });
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
      expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.text).toMatch(/^<!doctype html>/);
      expect(res.text).toContain('<a class="cta cta-in" href="/app">Open powdog');
      expect(res.text).not.toContain('<script');
    });

    it('sends a person with a valid login cookie to /app, among other cookies, the cookie anywhere in the header', async () => {
      const token = await cookieOf();
      for (const cookie of [`CF_Authorization=${token}`, `theme=dark; CF_Authorization=${token}; other=1`, `a=b;CF_Authorization= ${token} `]) {
        const res = await landing(cookie);
        expect(res).toMatchObject({ status: 302, location: '/app', cache: 'private, no-store', text: '' });
      }
    });

    it('shows the landing page for any cookie that isn’t a person’s valid login: expired, another app, another issuer, a service token, junk', async () => {
      const cookies = [
        `CF_Authorization=${await cookieOf({ exp: NOW / 1000 - 1 })}`,
        `CF_Authorization=${await cookieOf({ aud: ['other-app'] })}`,
        `CF_Authorization=${await cookieOf({ iss: 'https://evil.cloudflareaccess.com' })}`,
        `CF_Authorization=${await cookieOf({ nbf: NOW / 1000 + 60 })}`,
        `CF_Authorization=${await cookieOf({ email: undefined, common_name: 'menubar.access' })}`,
        `CF_Authorization="${await cookieOf()}"`, // only the raw value counts
        `XCF_Authorization=${await cookieOf()}`, // another cookie's name
        `other=${await cookieOf()}`,
        'CF_Authorization=not.a.token',
        'CF_Authorization=',
        'CF_Authorization',
        ';;=',
        '',
      ];
      for (const cookie of cookies) expect(await landing(cookie), cookie).toMatchObject({ status: 200, location: null });
    });

    it('never touches D1 or KV and creates no user, signed in or not', async () => {
      const untouchable = new Proxy({}, { get: () => { throw new Error('touched'); } });
      const w = worker({ now: () => NOW, keys: () => team.keyFor });
      const env = { DB: untouchable, POWDOG: untouchable, ACCESS_TEAM_DOMAIN: CFG.teamDomain, ACCESS_AUD: CFG.aud } as unknown as Env;
      const get = (headers: Record<string, string>) => w.fetch(new Request(`${ORIGIN}/`, { headers }), env);
      expect((await get({})).status).toBe(200);
      expect((await get({ Cookie: `CF_Authorization=${await cookieOf()}` })).status).toBe(302);
      // The fake env: no user row either.
      const s = setup();
      await landing(`CF_Authorization=${await cookieOf()}`, s);
      expect(s.users()).toEqual([]);
    });

    it('shows the landing page when the team’s keys can’t be fetched, never an error', async () => {
      const w = worker({
        now: () => NOW,
        keys: () => async () => {
          throw new Error('Access keys: HTTP 500');
        },
      });
      const { d1 } = fakeD1();
      const env: Env = { POWDOG: fakeKV(), DB: d1, ACCESS_TEAM_DOMAIN: CFG.teamDomain, ACCESS_AUD: CFG.aud };
      const res = await w.fetch(new Request(`${ORIGIN}/`, { headers: { Cookie: `CF_Authorization=${await cookieOf()}` } }), env);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('Open powdog');
    });
  });

  it('serves a linked service token (the menu bar) its user’s picks, home base included', async () => {
    const { call, store, link, serviceToken } = setup();
    await store();
    await call('PUT', '/api/me/home', { body: { lat: 50, lon: 15 } }); // the owner, in the browser
    link('menubar.access');
    const res = await call('GET', '/api/latest.json', { token: await serviceToken('menubar.access') });
    expect(res).toMatchObject({ status: 200, json: { homeBase: true } });
  });

  it('refuses a service token linked to nobody, creating no user', async () => {
    const { call, store, users, serviceToken } = setup();
    await store();
    expect((await call('GET', '/api/latest.json', { token: await serviceToken('unknown.access') })).status).toBe(403);
    expect(users()).toEqual([]);
  });

  it('lets a service token only read: it can’t change the home base', async () => {
    const { call, link, serviceToken, users } = setup();
    await call('GET', '/api/latest.json'); // creates the owner
    link('menubar.access');
    const res = await call('PUT', '/api/me/home', { token: await serviceToken('menubar.access'), body: { lat: 51, lon: 17 } });
    expect(res).toMatchObject({ status: 403, json: { error: 'a service token can only read' } });
    expect(users()).toEqual([{ email: 'rider@example.com', home_lat: null, home_lon: null }]);
  });

  describe('notifications (#172)', () => {
    const steps = ['start', 'test', 'confirm', 'off'] as const;

    it('turns them on in steps: start sends a test to a new pending topic, confirm makes it the user’s; the topic in no answer', async () => {
      const { call, store, kv, sent, topic } = setup();
      await store();
      const start = await call('PUT', '/api/me/notifications', { body: { step: 'start' } });
      expect(start).toMatchObject({ status: 200, cache: 'private, no-store', json: { state: 'connecting', testSent: true } });
      const [pending] = [...kv.data.entries()].filter(([k]) => k.startsWith('ntfy-pending:')).map(([, v]) => v);
      expect(pending).toMatch(/^powdog-[a-z0-9]{24}$/);
      expect(sent).toEqual([pending]);
      expect(topic()).toBeNull();
      const answers = [start.text];
      // The page shows it while connecting, the user's own page only.
      expect((await call('GET', '/app')).text).toContain(`<code>${pending}</code>`);
      for (const step of ['test', 'confirm', 'test', 'off'] as const) {
        const res = await call('PUT', '/api/me/notifications', { body: { step } });
        expect(res.status).toBe(200);
        answers.push(res.text);
        if (step === 'confirm') expect(topic()).toBe(pending);
      }
      expect(topic()).toBeNull();
      for (const text of answers) expect(text).not.toContain(pending!);
      expect(answers.map((a) => JSON.parse(a).state)).toEqual(['connecting', 'connecting', 'on', 'on', 'off']);
    });

    it('never puts the topic in /api/latest.json, for a user who is on', async () => {
      const { call, store, link, serviceToken, kv } = setup();
      await store();
      await call('PUT', '/api/me/notifications', { body: { step: 'start' } });
      const pending = [...kv.data.values()].find((v) => v.startsWith('powdog-'))!;
      await call('PUT', '/api/me/notifications', { body: { step: 'confirm' } });
      expect((await call('GET', '/app')).text).toContain(`<code>${pending}</code>`);
      expect((await call('GET', '/api/latest.json')).text).not.toContain(pending);
      link('menubar.access');
      const menuBar = await call('GET', '/api/latest.json', { token: await serviceToken('menubar.access') });
      expect(menuBar.status).toBe(200);
      expect(menuBar.text).not.toContain(pending);
    });

    it('answers 409 for a test or confirm with nothing on or pending, and 400 for any other step', async () => {
      const { call, topic } = setup();
      for (const step of ['test', 'confirm']) expect((await call('PUT', '/api/me/notifications', { body: { step } })).status).toBe(409);
      for (const body of [{ step: 'on' }, { step: '' }, {}, 'start', null]) {
        expect(await call('PUT', '/api/me/notifications', { body })).toMatchObject({ status: 400, json: { error: 'send {"step": "start" | "test" | "confirm" | "off"}' } });
      }
      expect(topic()).toBeNull();
    });

    it('takes a step only from the person’s browser, on the page itself, as JSON (ADR 0015)', async () => {
      const { call, link, serviceToken, kv, sent } = setup();
      await call('GET', '/api/latest.json'); // creates the owner
      link('menubar.access');
      for (const step of steps) {
        const body = { step };
        expect(await call('PUT', '/api/me/notifications', { body, token: await serviceToken('menubar.access') })).toMatchObject({ status: 403, json: { error: 'a service token can only read' } });
        expect((await call('PUT', '/api/me/notifications', { body, origin: 'https://other.example' })).status).toBe(403);
        expect((await call('PUT', '/api/me/notifications', { body, origin: null })).status).toBe(403);
        expect((await call('PUT', '/api/me/notifications', { body, type: 'text/plain' })).status).toBe(415);
      }
      expect(kv.data.size).toBe(0);
      expect(sent).toEqual([]);
    });
  });

  describe('favourite spots (#268)', () => {
    const favourites = async (call: ReturnType<typeof setup>['call']) => ((await call('GET', '/api/latest.json')).json as unknown as LatestView).favourites;

    it('adds and removes a catalogue spot, answering the user’s favourites, which the JSON view then carries', async () => {
      const { call, store } = setup();
      await store();
      expect(await favourites(call)).toBeUndefined();
      const add = await call('PUT', '/api/me/favourites', { body: { spotId: 'praded', favourite: true } });
      expect(add).toMatchObject({ status: 200, cache: 'private, no-store', json: { favourites: ['praded'] } });
      await call('PUT', '/api/me/favourites', { body: { spotId: 'hintertux', favourite: true } });
      // The fixture's run scores no spot: each with no day, in the catalogue's order.
      expect(await favourites(call)).toEqual([
        { spotId: 'praded', days: [] },
        { spotId: 'hintertux', days: [] },
      ]);
      // The phone page and the spot's page read them: Your spots has its card, the stars are filled.
      const app = (await call('GET', '/app')).text;
      expect(app).toContain('<a class="cardlink" href="/app/spot/praded?from=fav">');
      expect(app).toContain('data-fav="praded" aria-pressed="true"');
      expect((await call('GET', '/app/spot/praded')).text).toContain('data-fav="praded" aria-pressed="true"');
      const remove = await call('PUT', '/api/me/favourites', { body: { spotId: 'praded', favourite: false } });
      expect(remove).toMatchObject({ status: 200, json: { favourites: ['hintertux'] } });
      expect((await favourites(call))!.map((f) => f.spotId)).toEqual(['hintertux']);
    });

    it('refuses a bad body, and an id not in the catalogue without echoing it, changing nothing', async () => {
      const { call } = setup();
      for (const body of [{ spotId: 'praded' }, { spotId: 'praded', favourite: 'yes' }, { spotId: 7, favourite: true }, 'praded', null])
        expect(await call('PUT', '/api/me/favourites', { body })).toMatchObject({ status: 400, json: { error: 'send {"spotId": string, "favourite": boolean}' } });
      const unknown = await call('PUT', '/api/me/favourites', { body: { spotId: 'secret-spot-x9', favourite: true } });
      expect(unknown).toMatchObject({ status: 400, json: { error: 'spotId is not a catalogue spot' } });
      expect(unknown.text).not.toContain('secret-spot-x9');
      expect((await call('PUT', '/api/me/favourites', { body: { spotId: 'praded', favourite: false } })).json).toEqual({ favourites: [] });
    });

    it('saves only from the person’s browser, on the page itself, as JSON', async () => {
      const { call, store, link, serviceToken } = setup();
      await store();
      await call('GET', '/api/latest.json'); // creates the owner
      link('menubar.access');
      const body = { spotId: 'praded', favourite: true };
      expect(await call('PUT', '/api/me/favourites', { body, token: await serviceToken('menubar.access') })).toMatchObject({ status: 403, json: { error: 'a service token can only read' } });
      expect((await call('PUT', '/api/me/favourites', { body, origin: null })).status).toBe(403);
      expect((await call('PUT', '/api/me/favourites', { body, origin: 'https://other.example' })).status).toBe(403);
      expect((await call('PUT', '/api/me/favourites', { body, type: 'text/plain' })).status).toBe(415);
      expect(await favourites(call)).toBeUndefined();
      // The menu bar reads them through its token.
      await call('PUT', '/api/me/favourites', { body });
      const menuBar = await call('GET', '/api/latest.json', { token: await serviceToken('menubar.access') });
      expect((menuBar.json as unknown as LatestView).favourites).toEqual([{ spotId: 'praded', days: [] }]);
    });
  });

  describe('settings (#224, ADR 0015)', () => {
    it('hides the welcome card for good: saved on the user, gone from the next page', async () => {
      const { call, store, settings } = setup();
      await store();
      expect((await call('GET', '/app')).text).toContain('Welcome to powdog');
      const res = await call('PUT', '/api/me/settings', { body: { welcomeHidden: true } });
      expect(res).toMatchObject({ status: 200, cache: 'private, no-store', json: { settings: { welcomeHidden: true } } });
      expect(settings.get()).toBe('{"welcomeHidden":true}');
      const page = (await call('GET', '/app')).text;
      expect(page).not.toContain('Welcome to powdog');
      expect(page).toContain('No home base');
      // Settings stay on the page: never in the JSON view.
      expect((await call('GET', '/api/latest.json')).text).not.toContain('welcomeHidden');
    });

    it('refuses an unknown setting, a bad value or no setting, naming the field, and changes nothing', async () => {
      const { call, settings } = setup();
      expect(await call('PUT', '/api/me/settings', { body: { theme: 'dark' } })).toMatchObject({ status: 400, json: { error: 'unknown setting: theme' } });
      const bad = await call('PUT', '/api/me/settings', { body: { welcomeHidden: 'secret-value-x9' } });
      expect(bad).toMatchObject({ status: 400, json: { error: 'invalid value for welcomeHidden' } });
      expect(bad.text).not.toContain('secret-value-x9');
      for (const body of [{}, 'welcomeHidden', null]) expect((await call('PUT', '/api/me/settings', { body })).status).toBe(400);
      expect(settings.get()).toBeNull();
    });

    it('saves only from the person’s browser, on the page itself, as JSON', async () => {
      const { call, link, serviceToken, settings } = setup();
      await call('GET', '/api/latest.json'); // creates the owner
      link('menubar.access');
      const body = { welcomeHidden: true };
      expect(await call('PUT', '/api/me/settings', { body, token: await serviceToken('menubar.access') })).toMatchObject({ status: 403, json: { error: 'a service token can only read' } });
      expect((await call('PUT', '/api/me/settings', { body, origin: null })).status).toBe(403);
      expect((await call('PUT', '/api/me/settings', { body, origin: 'https://other.example' })).status).toBe(403);
      expect((await call('PUT', '/api/me/settings', { body, type: 'text/plain' })).status).toBe(415);
      expect(settings.get()).toBeNull();
    });

    it('reads stored junk as the defaults: the page still loads, with the card', async () => {
      const { call, store, settings } = setup();
      await store();
      await call('GET', '/app'); // creates the owner
      for (const raw of ['not json {', '[1,2]', '{"welcomeHidden":"yes","theme":"dark"}', 'null']) {
        settings.set(raw);
        const res = await call('GET', '/app');
        expect(res.status).toBe(200);
        expect(res.text).toContain('Welcome to powdog');
      }
      // A good change on top of junk keeps only what passes.
      settings.set('{"welcomeHidden":"yes","theme":"dark"}');
      expect((await call('PUT', '/api/me/settings', { body: { welcomeHidden: true } })).json).toEqual({ settings: { welcomeHidden: true } });
      expect(settings.get()).toBe('{"welcomeHidden":true}');
    });
  });
});

describe('asking for access (#270, ADR 0020)', () => {
  const ADMIN = 'admin@example.com';
  const SECRET = 'turnstile-secret-not-real';
  const TOPIC = 'owner-topic-x7k2';
  const ASK_CSP = `default-src 'none'; script-src https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;

  /**
   * The Worker set up for asking: Turnstile answering `human`, the fake Access API, ntfy kept; `env` overrides
   * the config (undefined leaves a value out).
   */
  const ask = (opts: { human?: boolean; env?: Partial<Env>; api?: Parameters<typeof fakeAccessApi>[0]; ntfyStatus?: number } = {}) => {
    const { d1, sqlite } = fakeD1();
    const env: Env = {
      POWDOG: fakeKV(),
      DB: d1,
      ACCESS_TEAM_DOMAIN: CFG.teamDomain,
      ACCESS_AUD: CFG.aud,
      NTFY_TOPIC: TOPIC,
      TURNSTILE_SITE_KEY: 'site-key-test',
      TURNSTILE_SECRET: SECRET,
      ADMIN_EMAIL: 'Admin@Example.com ',
      ACCESS_API_TOKEN: 'api-token-not-real',
      ACCESS_ACCOUNT_ID: 'acct-1',
      ACCESS_GROUP_ID: 'group-1',
      ...opts.env,
    };
    const api = fakeAccessApi(opts.api);
    const verified: URLSearchParams[] = [];
    const ntfy: Record<string, unknown>[] = [];
    const fetchFn = (async (url: string, init: RequestInit = {}) => {
      if (url.startsWith('https://challenges.cloudflare.com/')) {
        verified.push(init.body as URLSearchParams);
        return Response.json({ success: opts.human ?? true });
      }
      if (url.startsWith('https://api.cloudflare.com/')) return api.fetchFn(url, init);
      ntfy.push(JSON.parse(init.body as string) as Record<string, unknown>);
      return new Response('{}', { status: opts.ntfyStatus ?? 200 });
    }) as unknown as typeof fetch;
    // The lock's waits: a short real one, so a slow read can finish while another accept waits (#270).
    const w = worker({ now: () => NOW, keys: () => team.keyFor, fetch: fetchFn, sleep: () => new Promise((r) => setTimeout(r, 1)) });
    /** The form as a browser posts it: its own Origin unless given, form-urlencoded. */
    const post = async (fields: Record<string, string>, origin: string | null = ORIGIN) => {
      const headers: Record<string, string> = { 'content-type': 'application/x-www-form-urlencoded' };
      if (origin) headers['Origin'] = origin;
      const res = await w.fetch(new Request(`${ORIGIN}/ask`, { method: 'POST', headers, body: new URLSearchParams(fields) }), env);
      return { status: res.status, location: res.headers.get('location'), headers: res.headers, text: await res.text() };
    };
    const send = (email: string) => post({ email, 'cf-turnstile-response': 'token-ok' });
    const get = async (path: string, opts: { email?: string; token?: string | null; method?: string; body?: unknown; origin?: string | null } = {}) => {
      const token = opts.token === undefined ? await team.token(NOW, opts.email ? { email: opts.email } : {}) : opts.token;
      const headers: Record<string, string> = token ? { 'Cf-Access-Jwt-Assertion': token } : {};
      const method = opts.method ?? 'GET';
      if (method !== 'GET') {
        headers['Content-Type'] = 'application/json';
        const origin = opts.origin === undefined ? ORIGIN : opts.origin;
        if (origin) headers['Origin'] = origin;
      }
      const body = opts.body === undefined ? null : JSON.stringify(opts.body);
      const res = await w.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body }), env);
      const text = await res.text();
      const json = res.headers.get('content-type')?.startsWith('application/json') ? (JSON.parse(text) as Record<string, unknown>) : {};
      return { status: res.status, headers: res.headers, text, json };
    };
    const requests = () => sqlite.prepare('SELECT id, email, created_at FROM access_requests ORDER BY created_at').all() as { id: string; email: string; created_at: string }[];
    /** A request stored as the form would, `ago` ms before now. */
    const stored = (email: string, ago = 0) =>
      sqlite.prepare('INSERT INTO access_requests (id, email, created_at) VALUES (?, ?, ?)').run(crypto.randomUUID(), email, new Date(NOW - ago).toISOString());
    const user = (email: string) => sqlite.prepare("INSERT INTO users (id, email, created_at) VALUES (?, ?, '2026-11-30T00:00:00Z')").run(crypto.randomUUID(), email);
    const store = () => cloudflareStore(d1, env.POWDOG, () => NOW).store(run(RUN_AT));
    return { env, post, send, get, requests, stored, user, store, api, verified, ntfy, sqlite };
  };

  describe('the ask page at /ask', () => {
    it('is public, never cached, with its own policy: Turnstile’s script and frame, posting only to itself, no location', async () => {
      const a = ask();
      const res = await a.get('/ask', { token: null });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(res.headers.get('content-security-policy')).toBe(ASK_CSP);
      expect(res.headers.get('permissions-policy')).toBe('geolocation=()');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      // `same-origin`, not `no-referrer`: with no-referrer a browser's form post carries `Origin: null`, which the
      // Origin check below would refuse every time.
      expect(res.headers.get('referrer-policy')).toBe('same-origin');
      expect(res.text).toContain('<div class="cf-turnstile" data-sitekey="site-key-test"></div>');
      expect(res.text).toContain('<form class="card askform" method="post" action="/ask">');
    });

    it('leaves the landing page and the app their own policy: no script on /, no form posts, no referrer', async () => {
      const a = ask();
      await a.store();
      const [landing, app] = [await a.get('/', { token: null }), await a.get('/app')];
      const pageCsp = `default-src 'none'; script-src ${HOME_SCRIPT_HASH}; connect-src 'self'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
      for (const res of [landing, app]) {
        expect(res.headers.get('content-security-policy')).toBe(pageCsp);
        expect(res.headers.get('referrer-policy')).toBe('no-referrer');
        expect(res.headers.get('permissions-policy')).toBe('geolocation=(self)');
      }
      expect(landing.text).toContain('<a href="/ask">Ask for access →</a>');
      expect(landing.text).not.toContain('<script');
    });

    it('shows only the fixed answers the address names, nothing else of the address', async () => {
      const a = ask();
      expect((await a.get('/ask?sent', { token: null })).text).toContain('Thanks: your request is with the admin.');
      expect((await a.get('/ask?busy', { token: null })).text).toContain('Too many requests just now');
      expect((await a.get('/ask?not-human', { token: null })).text).toContain('not a bot');
      expect((await a.get('/ask?bad-email', { token: null })).text).toContain('doesn’t look like an email');
      const odd = await a.get('/ask?evil=%3Cscript%3Ex', { token: null });
      expect(odd.text).toContain('<form');
      expect(odd.text).not.toContain('evil');
    });

    it('says asking isn’t open yet, without a form, while the widget, its secret or the admin is missing', async () => {
      for (const missing of ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET', 'ADMIN_EMAIL'] as const) {
        const res = await ask({ env: { [missing]: '' } }).get('/ask', { token: null });
        expect(res.status, missing).toBe(200);
        expect(res.text).toContain('Asking for access isn’t open yet.');
        expect(res.text).not.toContain('<form');
        expect(res.text).not.toContain('<script');
      }
    });
  });

  describe('POST /ask', () => {
    it('refuses a post without the Worker’s own Origin, storing and sending nothing', async () => {
      const a = ask();
      for (const origin of ['https://other.example', 'null', null]) {
        const res = await a.post({ email: 'new@example.com', 'cf-turnstile-response': 'token-ok' }, origin);
        expect(res.status, String(origin)).toBe(403);
      }
      expect(a.requests()).toEqual([]);
      expect(a.verified).toEqual([]);
      expect(a.ntfy).toEqual([]);
    });

    it('answers 503 with the closed page while asking isn’t set up', async () => {
      const a = ask({ env: { TURNSTILE_SECRET: '' } });
      const res = await a.send('new@example.com');
      expect(res.status).toBe(503);
      expect(res.text).toContain('Asking for access isn’t open yet.');
      expect(a.requests()).toEqual([]);
    });

    it('stores a new request, lowercased, and tells the admin by ntfy without the email, with a link to the requests', async () => {
      const a = ask();
      const res = await a.send('  New@Example.com ');
      expect(res).toMatchObject({ status: 303, location: '/ask?sent' });
      expect(res.headers.get('referrer-policy')).toBe('same-origin');
      expect(a.requests().map((r) => [r.email, r.created_at])).toEqual([['new@example.com', new Date(NOW).toISOString()]]);
      expect(a.verified.map((b) => [...b.entries()])).toEqual([
        [
          ['secret', SECRET],
          ['response', 'token-ok'],
        ],
      ]);
      expect(a.ntfy).toEqual([{ topic: TOPIC, title: 'Someone asked for access', message: '1 waiting', priority: 3, click: `${ORIGIN}/app/requests` }]);
      expect(JSON.stringify(a.ntfy).toLowerCase()).not.toContain('new@example.com');
    });

    it('answers a repeat, an existing user and the admin the same, storing and sending nothing more', async () => {
      const a = ask();
      await a.send('new@example.com');
      a.user('Rider@example.com');
      for (const email of ['new@example.com', 'NEW@example.com', 'rider@example.com', 'admin@example.com']) {
        expect(await a.send(email), email).toMatchObject({ status: 303, location: '/ask?sent' });
      }
      expect(a.requests().map((r) => r.email)).toEqual(['new@example.com']);
      expect(a.ntfy).toHaveLength(1);
    });

    it('answers a failed Turnstile check “not human” and a bad email “bad-email”, storing nothing', async () => {
      const bot = ask({ human: false });
      expect(await bot.send('new@example.com')).toMatchObject({ status: 303, location: '/ask?not-human' });
      const a = ask();
      expect(await a.post({ email: 'new@example.com' })).toMatchObject({ status: 303, location: '/ask?not-human' }); // no token
      expect(a.verified).toEqual([]);
      for (const email of ['nope', 'a@b', 'two@@example.com', ''])
        expect(await a.send(email), email).toMatchObject({ status: 303, location: '/ask?bad-email' });
      expect([...bot.requests(), ...a.requests()]).toEqual([]);
      expect([...bot.ntfy, ...a.ntfy]).toEqual([]);
    });

    it('is busy for everyone, a known email too, at 10 requests in the last hour or 50 waiting', async () => {
      const hour = ask();
      for (let i = 0; i < 10; i++) hour.stored(`r${i}@example.com`, 30 * 60_000);
      hour.stored('older@example.com', 2 * 3_600_000);
      for (const email of ['new@example.com', 'r1@example.com', 'admin@example.com'])
        expect(await hour.send(email), email).toMatchObject({ status: 303, location: '/ask?busy' });
      const waiting = ask();
      for (let i = 0; i < 50; i++) waiting.stored(`w${i}@example.com`, 5 * 3_600_000);
      expect(await waiting.send('new@example.com')).toMatchObject({ location: '/ask?busy' });
      expect(await waiting.send('w3@example.com')).toMatchObject({ location: '/ask?busy' });
      expect(hour.requests()).toHaveLength(11);
      expect(waiting.requests()).toHaveLength(50);
      expect([...hour.ntfy, ...waiting.ntfy]).toEqual([]);
      // One under both limits: taken.
      const under = ask();
      for (let i = 0; i < 9; i++) under.stored(`u${i}@example.com`, 60_000);
      expect(await under.send('new@example.com')).toMatchObject({ location: '/ask?sent' });
    });

    it('still answers thanks when ntfy fails, logging no value', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const a = ask({ ntfyStatus: 500 });
      expect(await a.send('new@example.com')).toMatchObject({ status: 303, location: '/ask?sent' });
      expect(a.requests()).toHaveLength(1);
      expect(warn).toHaveBeenCalledWith('access request: ntfy failed');
      expect(JSON.stringify(warn.mock.calls)).not.toContain('example.com');
      expect(JSON.stringify(warn.mock.calls)).not.toContain(TOPIC);
      warn.mockRestore();
    });
  });

  describe('the admin’s requests', () => {
    it('lists the waiting requests and the seats taken for the admin only; anyone else, a service token too, gets the 404 page', async () => {
      const a = ask();
      a.stored('first@example.com', 60_000);
      const admin = await a.get('/app/requests', { email: ADMIN });
      expect(admin.status).toBe(200);
      expect(admin.headers.get('cache-control')).toBe('private, no-store');
      expect(admin.text).toContain('<b>first@example.com</b>');
      expect(admin.text).toContain('1 of 50 seats'); // the admin's own row
      expect((await a.get('/app/requests', { token: null })).status).toBe(403);
      const other = await a.get('/app/requests');
      expect(other.status).toBe(404);
      expect(other.text).toContain('No such spot');
      expect(other.text).not.toContain('first@example.com');
      a.sqlite
        .prepare("INSERT INTO service_tokens (client_id, user_id, label, created_at) SELECT 'menubar.access', id, 'menu bar', '2026-11-30T00:00:00Z' FROM users WHERE email = ?")
        .run(ADMIN);
      const token = await team.token(NOW, { email: undefined, common_name: 'menubar.access' });
      expect((await a.get('/app/requests', { token })).status).toBe(404);
      expect((await ask({ env: { ADMIN_EMAIL: '' } }).get('/app/requests', { email: ADMIN })).status).toBe(404);
    });

    it('shows the admin, and only the admin, a row to the requests on More, never in the JSON', async () => {
      const a = ask();
      await a.store();
      a.stored('first@example.com', 60_000);
      a.stored('second@example.com', 30_000);
      expect((await a.get('/app', { email: ADMIN })).text).toContain('<a class="row" href="/app/requests">Access requests (2)</a>');
      expect((await a.get('/app')).text).not.toContain('/app/requests');
      expect((await a.get('/api/latest.json', { email: ADMIN })).text).not.toMatch(/requests|example\.com/);
    });

    it('accepts: adds the email to the Access group first, then deletes the request, answering the email for the mailto', async () => {
      const a = ask();
      a.stored('new@example.com', 60_000);
      const { id } = a.requests()[0]!;
      const res = await a.get('/api/admin/requests', { email: ADMIN, method: 'PUT', body: { id, decision: 'accept' } });
      expect(res).toMatchObject({ status: 200, json: { decided: 'accept', email: 'new@example.com' } });
      expect(res.headers.get('cache-control')).toBe('private, no-store');
      expect(a.api.calls.map((c) => c.method)).toEqual(['GET', 'PUT']);
      expect(a.api.calls[0]!.url).toBe('https://api.cloudflare.com/client/v4/accounts/acct-1/access/groups/group-1');
      expect((a.api.calls[1]!.body as { include: unknown[] }).include).toContainEqual({ email: { email: 'new@example.com' } });
      expect(a.requests()).toEqual([]);
      // No user yet: it's made at their first sign-in.
      expect(a.sqlite.prepare('SELECT email FROM users').all()).toEqual([{ email: ADMIN }]);
    });

    it('accepts one at a time: two at once, with a slow read of the group, both end up in it (ADR 0020)', async () => {
      // Without the lock both read [owner] and each writes back its own email only: one is lost.
      const a = ask({ api: { lag: () => new Promise((r) => setTimeout(r, 20)) } });
      a.stored('one@example.com', 60_000);
      a.stored('two@example.com', 30_000);
      const ids = a.requests().map((r) => r.id);
      const answers = await Promise.all(ids.map((id) => a.get('/api/admin/requests', { email: ADMIN, method: 'PUT', body: { id, decision: 'accept' } })));
      expect(answers.map((r) => r.status)).toEqual([200, 200]);
      // Whichever goes first: both kept.
      expect(a.api.group().include.map((r) => r.email.email).sort()).toEqual(['one@example.com', 'owner@example.com', 'two@example.com']);
      expect(a.api.calls.map((c) => c.method)).toEqual(['GET', 'PUT', 'GET', 'PUT']);
      expect(a.requests()).toEqual([]);
      expect(a.sqlite.prepare('SELECT * FROM access_lock').all()).toEqual([]);
    });

    it('answers 503 and keeps the request while another accept holds the lock past the wait', async () => {
      const a = ask();
      a.stored('new@example.com', 60_000);
      a.sqlite.prepare("INSERT INTO access_lock (name, token, taken_at) VALUES ('access-group', 'someone-else', ?)").run(new Date(NOW).toISOString());
      const { id } = a.requests()[0]!;
      const res = await a.get('/api/admin/requests', { email: ADMIN, method: 'PUT', body: { id, decision: 'accept' } });
      expect(res).toMatchObject({ status: 503, json: { error: 'another accept is running: try again' } });
      expect(a.requests()).toHaveLength(1);
      expect(a.api.calls).toEqual([]);
      expect(a.sqlite.prepare('SELECT token FROM access_lock').all()).toEqual([{ token: 'someone-else' }]);
    });

    it('keeps the request when the Access API fails (502) or isn’t set up (503)', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const cases: [Parameters<typeof ask>[0], number][] = [
        [{ api: { putStatus: 500 } }, 502],
        [{ api: { getStatus: 403 } }, 502],
        [{ env: { ACCESS_API_TOKEN: '' } }, 503],
        [{ env: { ACCESS_GROUP_ID: '' } }, 503],
      ];
      for (const [opts, status] of cases) {
        const a = ask(opts);
        a.stored('new@example.com', 60_000);
        const { id } = a.requests()[0]!;
        const res = await a.get('/api/admin/requests', { email: ADMIN, method: 'PUT', body: { id, decision: 'accept' } });
        expect(res.status).toBe(status);
        expect(res.text).not.toContain('new@example.com');
        expect(a.requests()).toHaveLength(1);
      }
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/new@example\.com|api-token-not-real/);
      warn.mockRestore();
    });

    it('turns down: deletes the request without calling the API', async () => {
      const a = ask();
      a.stored('new@example.com', 60_000);
      const { id } = a.requests()[0]!;
      const res = await a.get('/api/admin/requests', { email: ADMIN, method: 'PUT', body: { id, decision: 'decline' } });
      expect(res).toMatchObject({ status: 200, json: { decided: 'decline' } });
      expect(res.text).not.toContain('new@example.com');
      expect(a.requests()).toEqual([]);
      expect(a.api.calls).toEqual([]);
    });

    it('answers 404 for an unknown id or anyone but the admin, 400 for a bad body, 403 from another page, without echoing', async () => {
      const a = ask();
      a.stored('new@example.com', 60_000);
      const { id } = a.requests()[0]!;
      const put = (body: unknown, opts: { email?: string; origin?: string | null } = { email: ADMIN }) => a.get('/api/admin/requests', { ...opts, method: 'PUT', body });
      const unknown = await put({ id: 'secret-id-x9', decision: 'accept' });
      expect(unknown).toMatchObject({ status: 404, json: { error: 'no such request' } });
      expect(unknown.text).not.toContain('secret-id-x9');
      expect(await put({ id, decision: 'maybe' })).toMatchObject({ status: 400, json: { error: 'send {"id": string, "decision": "accept" | "decline"}' } });
      expect(await put({ id, decision: 'accept' }, {})).toMatchObject({ status: 404, json: { error: 'not found' } });
      expect((await put({ id, decision: 'accept' }, { email: ADMIN, origin: 'https://other.example' })).status).toBe(403);
      expect((await put({ id, decision: 'accept' }, { email: ADMIN, origin: null })).status).toBe(403);
      expect(a.requests()).toHaveLength(1);
      expect(a.api.calls).toEqual([]);
    });
  });
});

describe('suggesting a spot (#274, ADR 0023)', () => {
  const RIDER = 'rider@example.com';
  let appKey: Awaited<ReturnType<typeof testAppKey>>;
  beforeAll(async () => {
    appKey = await testAppKey();
  });

  /** The Worker set up for suggesting: the App's made-up key, the fake GitHub and geocoding; `env` overrides ('' leaves a value out). */
  const suggest = (opts: { env?: Partial<Env>; github?: Parameters<typeof fakeGitHub>[0] } = {}) => {
    const { d1, sqlite } = fakeD1();
    const env: Env = {
      POWDOG: fakeKV(),
      DB: d1,
      ACCESS_TEAM_DOMAIN: CFG.teamDomain,
      ACCESS_AUD: CFG.aud,
      COLLECT_REPO: 'example-owner/powdog',
      SUGGEST_APP_ID: '123456',
      SUGGEST_APP_PRIVATE_KEY: appKey.pem,
      ...opts.env,
    };
    const github = fakeGitHub(opts.github);
    const w = worker({ now: () => NOW, keys: () => team.keyFor, fetch: github.fetchFn });
    const call = async (method: string, path: string, o: { body?: unknown; origin?: string | null; type?: string | null; token?: string | null } = {}) => {
      const token = o.token === undefined ? await team.token(NOW) : o.token;
      const headers: Record<string, string> = token ? { 'Cf-Access-Jwt-Assertion': token } : {};
      if (method !== 'GET') {
        const origin = o.origin === undefined ? ORIGIN : o.origin;
        const type = o.type === undefined ? 'application/json' : o.type;
        if (origin) headers['Origin'] = origin;
        if (type) headers['Content-Type'] = type;
      }
      const body = o.body === undefined ? null : JSON.stringify(o.body);
      const res = await w.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body }), env);
      const text = await res.text();
      const json = res.headers.get('content-type')?.startsWith('application/json') ? (JSON.parse(text) as Record<string, unknown>) : {};
      return { status: res.status, text, json, headers: res.headers };
    };
    const send = (body: unknown, o: Omit<Parameters<typeof call>[2], 'body'> = {}) => call('POST', '/api/me/spot-suggestions', { ...o, body });
    const rows = () => sqlite.prepare('SELECT user_id, issue_number, spot_name, created_at FROM spot_suggestions ORDER BY created_at').all() as Record<string, unknown>[];
    /** A suggestion stored for the user with this email (made if new), `ago` ms before now. */
    const stored = (email: string, issue: number, name: string, ago = 0) => {
      sqlite.prepare("INSERT OR IGNORE INTO users (id, email, created_at) VALUES (?, ?, '2026-11-30T00:00:00Z')").run(crypto.randomUUID(), email);
      sqlite
        .prepare('INSERT INTO spot_suggestions (id, user_id, issue_number, spot_name, created_at) SELECT ?, id, ?, ?, ? FROM users WHERE email = ?')
        .run(crypto.randomUUID(), issue, name, new Date(NOW - ago).toISOString(), email);
    };
    const store = () => cloudflareStore(d1, env.POWDOG, () => NOW).store(run(RUN_AT));
    return { call, send, rows, stored, store, github, sqlite };
  };

  const valid = { name: 'Hala Długa', country: 'PL', note: 'Touring, open meadows.' };

  it('files the request through the App: the installation, an issues-write token, the issue in the form’s markdown, then stores the row', async () => {
    const s = suggest();
    const res = await s.send({ ...valid, point: '49.528, 19.317', credit: { name: 'Ola' } });
    expect(res).toMatchObject({ status: 200, json: { issue: ISSUE_NUMBER, url: `https://github.com/example-owner/powdog/issues/${ISSUE_NUMBER}` } });
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(s.github.calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://api.github.com/repos/example-owner/powdog/installation',
      `POST https://api.github.com/app/installations/${INSTALLATION_ID}/access_tokens`,
      'POST https://api.github.com/repos/example-owner/powdog/issues',
    ]);
    expect(s.github.calls[1]!.body).toEqual({ permissions: { issues: 'write' }, repositories: ['powdog'] });
    const issue = s.github.calls[2]!.body as { title: string; body: string; labels: string[] };
    expect(issue.title).toBe('Spot: Hala Długa');
    expect(issue.labels).toEqual(['spot-request']);
    expect(issue.body).toContain('### Coordinates\n\n49.528, 19.317\n\n### What and why\n\nTouring, open meadows\\.\n\nSuggested in the app by Ola.\n\n### Done when');
    // Nothing about who sent it: no email, no user id, in any call.
    const users = s.sqlite.prepare('SELECT id FROM users').all() as { id: string }[];
    for (const c of s.github.calls) {
      expect(JSON.stringify(c)).not.toContain('example.com');
      for (const u of users) expect(JSON.stringify(c)).not.toContain(u.id);
    }
    // The row after GitHub's 201, the spot's name only: never the credited name.
    expect(s.rows()).toEqual([{ user_id: users[0]!.id, issue_number: ISSUE_NUMBER, spot_name: 'Hala Długa', created_at: new Date(NOW).toISOString() }]);
    expect(JSON.stringify(s.rows())).not.toContain('Ola');
  });

  it('adds the label when GitHub dropped it from the new issue, with the same token, and makes no such call when it’s there', async () => {
    const kept = suggest();
    expect((await kept.send(valid)).status).toBe(200);
    expect(kept.github.calls.some((c) => c.url.endsWith('/labels'))).toBe(false);
    const dropped = suggest({ github: { issueLabels: [] } });
    expect(await dropped.send(valid)).toMatchObject({ status: 200, json: { issue: ISSUE_NUMBER } });
    expect(dropped.github.calls.map((c) => `${c.method} ${c.url}`).at(-1)).toBe(`POST https://api.github.com/repos/example-owner/powdog/issues/${ISSUE_NUMBER}/labels`);
    expect(dropped.github.calls.at(-1)).toMatchObject({ auth: 'Bearer ghs_test_not_real', body: { labels: ['spot-request'] } });
    expect(dropped.rows()).toHaveLength(1);
  });

  it('still answers 200 and stores the row when the label can’t be added, logging one line without values', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = suggest({ github: { issueLabels: [], labelStatus: 500 } });
    expect(await s.send({ ...valid, credit: { name: 'Ola' } })).toMatchObject({ status: 200, json: { issue: ISSUE_NUMBER, url: `https://github.com/example-owner/powdog/issues/${ISSUE_NUMBER}` } });
    expect(s.rows()).toHaveLength(1);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(["spot suggestion: the label couldn't be added, HTTP 500"]);
    warn.mockRestore();
  });

  it('says suggesting isn’t open yet, on More and as a 503 on both routes, until the App’s id, its key and the repository are set', async () => {
    for (const env of [{ SUGGEST_APP_ID: '' }, { SUGGEST_APP_PRIVATE_KEY: '' }, { COLLECT_REPO: '' }]) {
      const s = suggest({ env });
      await s.store();
      const app = await s.call('GET', '/app');
      expect(app.text, JSON.stringify(env)).toContain('<p class="row">Suggesting a spot isn’t open yet.</p>');
      expect(app.text).not.toContain('data-suggest-search');
      expect(await s.call('GET', '/api/me/spot-search?name=Pilsko&country=PL')).toMatchObject({ status: 503, json: { error: 'suggesting a spot isn’t open yet' } });
      expect((await s.send(valid)).status).toBe(503);
      expect(s.github.calls).toEqual([]);
    }
    const open = suggest();
    await open.store();
    expect((await open.call('GET', '/app')).text).toContain('<summary>Suggest a spot <span class="chev" aria-hidden="true">›</span></summary>');
  });

  it('takes a suggestion only from the person’s browser, on the page itself, as JSON, refusing a bad one by its field, calling and storing nothing', async () => {
    const s = suggest();
    expect(await s.send(valid, { origin: 'https://other.example' })).toMatchObject({ status: 403, json: { error: 'send changes from the page itself (Origin)' } });
    expect((await s.send(valid, { origin: null })).status).toBe(403);
    expect(await s.send(valid, { type: 'text/plain' })).toMatchObject({ status: 415, json: { error: 'send changes as application/json' } });
    expect((await s.send(valid, { token: await team.token(NOW, { email: undefined, common_name: 'menubar.access' }) })).status).toBe(403);
    expect((await s.send(valid, { token: null })).status).toBe(403);
    const bad = await s.send({ ...valid, name: '<b>@octocat</b>'.repeat(10) });
    expect(bad).toMatchObject({ status: 400, json: { error: 'name: 1 to 80 characters' } });
    expect(bad.text).not.toContain('octocat');
    expect(await s.send({ ...valid, point: 'https://maps.app.goo.gl/x' })).toMatchObject({ status: 400 });
    expect((await s.send({ ...valid, point: '49.5, 19.3', lat: 49.5, lon: 19.3 })).json.error).toBe('point: send a map link or lat and lon, not both');
    expect((await s.send('nope')).status).toBe(400);
    expect(s.github.calls).toEqual([]);
    expect(s.rows()).toEqual([]);
  });

  it('files 3 a user and 10 for everyone each UTC day, then a 429 naming which limit, calling GitHub no more', async () => {
    const s = suggest();
    // Yesterday's (by UTC) don't count: NOW is 05:17 UTC, so 6 h ago is the day before.
    for (const n of [1, 2, 3]) s.stored(RIDER, n, `Old ${n}`, 6 * 3_600_000);
    for (const n of [4, 5]) s.stored(RIDER, n, `Mine ${n}`);
    expect((await s.send(valid)).status).toBe(200);
    expect(await s.send(valid)).toMatchObject({ status: 429, json: { limit: 'user', error: 'you’ve suggested 3 spots today: try again tomorrow' } });
    const day = suggest();
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) day.stored(`other${n}@example.com`, n, `Spot ${n}`);
    expect((await day.send(valid)).status).toBe(200);
    expect(await day.send(valid)).toMatchObject({ status: 429, json: { limit: 'day', error: 'today’s suggestions are all in: try again tomorrow' } });
    expect(day.github.calls.filter((c) => c.url.endsWith('/issues'))).toHaveLength(1);
  });

  it('answers 502 and stores nothing when GitHub fails at any step or the key is PKCS#1, logging the step without values', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const github of [{ installationStatus: 404 }, { tokenStatus: 403 }, { issueStatus: 410 }]) {
      const s = suggest({ github });
      expect(await s.send({ ...valid, credit: { name: 'Ola' } })).toMatchObject({ status: 502, json: { error: 'GitHub didn’t take it: nothing was sent, try again later' } });
      expect(s.rows()).toEqual([]);
    }
    const pkcs1 = suggest({ env: { SUGGEST_APP_PRIVATE_KEY: appKey.pkcs1 } });
    expect((await pkcs1.send(valid)).status).toBe(502);
    expect(pkcs1.github.calls).toEqual([]);
    const logged = warn.mock.calls.map((c) => String(c[0]));
    expect(logged).toEqual([
      'spot suggestion: GitHub installation: HTTP 404',
      'spot suggestion: GitHub token: HTTP 403',
      'spot suggestion: GitHub issue: HTTP 410',
      'spot suggestion: the App key is PKCS#1 ("BEGIN RSA PRIVATE KEY"): convert it with openssl pkcs8 -topk8 -nocrypt (docs/self-hosting.md)',
    ]);
    for (const line of logged) expect(line).not.toMatch(/Hala|Ola|example\.com|ghs_|PRIVATE KEY-----/);
    warn.mockRestore();
  });

  it('searches places in one geocoding call: the country’s matches with the catalogue spots near them, for a service token too', async () => {
    const geocoding = { results: [{ name: 'Praděd', latitude: 50.0833, longitude: 17.2333, elevation: 1491, admin1: 'Olomoucký kraj', country_code: 'CZ' }] };
    const s = suggest({ github: { geocoding } });
    const res = await s.call('GET', '/api/me/spot-search?name=Prad%C4%9Bd&country=CZ');
    expect(res.status).toBe(200);
    const [match] = (res.json as { matches: { name: string; elevationM: number; near: { id: string }[] }[] }).matches;
    expect(match).toMatchObject({ name: 'Praděd', elevationM: 1491 });
    expect(match!.near[0]!.id).toBe('praded');
    expect(s.github.calls.map((c) => c.url)).toEqual(['https://geocoding-api.open-meteo.com/v1/search?name=Prad%C4%9Bd&count=10&language=en&format=json']);
    s.sqlite.prepare("INSERT INTO service_tokens (client_id, user_id, label, created_at) SELECT 'menubar.access', id, 'menu bar', '2026-11-30T00:00:00Z' FROM users").run();
    const token = await team.token(NOW, { email: undefined, common_name: 'menubar.access' });
    expect((await s.call('GET', '/api/me/spot-search?name=Prad%C4%9Bd&country=SK', { token })).json).toEqual({ matches: [] });
  });

  it('refuses a bad search by its field, and says a failed geocoding failed, never crashing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = suggest();
    expect(await s.call('GET', '/api/me/spot-search?name=&country=PL')).toMatchObject({ status: 400, json: { error: 'name: 1 to 80 characters' } });
    expect(await s.call('GET', '/api/me/spot-search?name=Pilsko&country=GB')).toMatchObject({ status: 400, json: { error: 'country: one of the catalogue’s countries' } });
    expect(s.github.calls).toEqual([]);
    expect(await s.call('GET', '/api/me/spot-search?name=Pilsko&country=PL')).toMatchObject({ status: 200, json: { matches: [] } });
    for (const github of [{ geocodingDown: true }, { geocodingStatus: 500 }, { geocoding: { results: 'x' } }]) {
      expect(await suggest({ github }).call('GET', '/api/me/spot-search?name=Pilsko&country=PL'), JSON.stringify(github)).toMatchObject({
        status: 502,
        json: { error: 'the place search failed: try again' },
      });
    }
    warn.mockRestore();
  });

  it('lists the user’s own suggestions on More, newest first, linked to their issues, never in the JSON', async () => {
    const s = suggest();
    await s.store();
    s.stored(RIDER, 11, 'Older <Hill>', 60_000);
    s.stored(RIDER, 12, 'Newer Hill');
    s.stored('other@example.com', 13, 'Someone Else’s');
    const more = (await s.call('GET', '/app')).text;
    expect(more).toContain(
      '<details class="row"><summary>Your suggestions <span class="muted">2</span></summary><ul>' +
        '<li><a href="https://github.com/example-owner/powdog/issues/12" target="_blank" rel="noopener">Newer Hill</a> <span class="muted">#12 · 29 Nov</span></li>' +
        '<li><a href="https://github.com/example-owner/powdog/issues/11" target="_blank" rel="noopener">Older &lt;Hill&gt;</a> <span class="muted">#11 · 29 Nov</span></li></ul></details>',
    );
    expect(more).not.toContain('Someone Else');
    const json = (await s.call('GET', '/api/latest.json')).text;
    expect(json).not.toContain('Newer Hill');
    expect(json).not.toContain('suggest');
  });

  it('deletes the suggestions with the account', async () => {
    const s = suggest();
    s.stored(RIDER, 1, 'Hill');
    s.sqlite.exec('PRAGMA foreign_keys = ON');
    s.sqlite.prepare('DELETE FROM users WHERE email = ?').run(RIDER);
    expect(s.rows()).toEqual([]);
  });
});

describe('worker scheduled', () => {
  // The hourly cron (#77, #87): at a collect hour it starts the collector, then always runs the watch.
  const cron = async (iso: string, githubStatus: number) => {
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url);
      return new Response(null, { status: url.startsWith('https://api.github.com') ? githubStatus : 200 });
    }) as unknown as typeof fetch;
    const { d1 } = fakeD1();
    const env: Env = {
      POWDOG: fakeKV(),
      DB: d1,
      ACCESS_TEAM_DOMAIN: CFG.teamDomain,
      ACCESS_AUD: CFG.aud,
      NTFY_TOPIC: 'test-topic-x7k2',
      COLLECT_REPO: 'example-owner/powdog',
      GITHUB_DISPATCH_TOKEN: 'test-token-not-real',
    };
    // The latest run is 12 h old, so the watch has something to say.
    await cloudflareStore(d1, env.POWDOG, () => Date.parse(iso)).store(run(new Date(Date.parse(iso) - 12 * 3_600_000).toISOString()));
    await worker({ now: () => Date.parse(iso), fetch: fetchFn }).scheduled({} as ScheduledController, env);
    return urls.map((u) => new URL(u).host);
  };

  it('starts the collector at a collect hour, and the watch still alerts', async () => {
    expect(await cron('2026-12-01T10:07:00Z', 204)).toEqual(['api.github.com', 'ntfy.sh']);
  });

  it('starts nothing outside the collect hours', async () => {
    expect(await cron('2026-12-01T11:07:00Z', 204)).toEqual(['ntfy.sh']);
  });

  it('when GitHub refuses the start, the watch still runs', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await cron('2026-12-01T10:07:00Z', 401)).toEqual(['api.github.com', 'ntfy.sh']);
    warn.mockRestore();
  });
});
