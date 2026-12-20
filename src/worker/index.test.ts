import { beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../core/store.fixture.ts';
import type { LatestView } from '../core/serve.ts';
import { CFG, testTeam } from './access-fixture.ts';
import { fakeD1, fakeKV } from './fake-cloudflare.ts';
import { HOME_SCRIPT, HOME_SCRIPT_HASH } from '../web/home-script.ts';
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

const setup = (now = NOW) => {
  const { d1, sqlite } = fakeD1();
  const kv = fakeKV();
  const env: Env = { POWDOG: kv, DB: d1, ACCESS_TEAM_DOMAIN: CFG.teamDomain, ACCESS_AUD: CFG.aud };
  /** The topics ntfy was sent to (the test message, #172); nothing leaves the test. */
  const sent: string[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    sent.push((JSON.parse(init.body as string) as { topic: string }).topic);
    return new Response('{}');
  }) as unknown as typeof fetch;
  const w = worker({ now: () => now, keys: () => team.keyFor, fetch: fetchFn });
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
  /** Links a service token to the user with this email, as the owner does once (README). */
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
    it('serves a catalogue spot’s page to the signed-in user, as /app is served: never cached, the same policy, the home script for its star (#268)', async () => {
      const { call, store } = setup();
      await store();
      const [app, res] = [await call('GET', '/app'), await call('GET', '/app/spot/praded')];
      expect(res).toMatchObject({ status: 200, cache: 'private, no-store' });
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(res.headers.get('content-security-policy')).toBe(app.headers.get('content-security-policy'));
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

  it('answers 404 for other paths and 405 for other methods, before any sign-in check', async () => {
    const { call } = setup();
    expect((await call('GET', '/nope', { token: null })).status).toBe(404);
    expect((await call('GET', '/app/', { token: null })).status).toBe(404);
    expect((await call('POST', '/', { token: null })).status).toBe(405);
    expect((await call('POST', '/app', { token: null })).status).toBe(405);
    expect((await call('POST', '/api/latest.json', { token: null })).status).toBe(405);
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
      expect(res.text).toContain('<a class="cta" href="/app">Open powdog</a>');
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
