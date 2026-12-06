import { beforeAll, describe, expect, it, vi } from 'vitest';
import { run } from '../core/store.fixture.ts';
import type { LatestView } from '../core/serve.ts';
import { CFG, testTeam } from './access-fixture.ts';
import { fakeD1, fakeKV } from './fake-cloudflare.ts';
import { type Env, worker } from './index.ts';
import { cloudflareStore } from './store.ts';

// The Worker's routes (#64) on a fake env: the real migration SQL, a made-up Access team.

const RUN_AT = '2026-11-29T04:17:00.000Z';
const NOW = Date.parse(RUN_AT) + 3_600_000;
let team: Awaited<ReturnType<typeof testTeam>>;
beforeAll(async () => {
  team = await testTeam();
});

const setup = (now = NOW) => {
  const { d1, sqlite } = fakeD1();
  const env: Env = { POWDOG: fakeKV(), DB: d1, ACCESS_TEAM_DOMAIN: CFG.teamDomain, ACCESS_AUD: CFG.aud };
  const w = worker({ now: () => now, keys: () => team.keyFor });
  const call = async (method: string, path: string, opts: { token?: string | null; body?: unknown } = {}) => {
    const token = opts.token === undefined ? await team.token(now) : opts.token;
    const headers: Record<string, string> = token ? { 'Cf-Access-Jwt-Assertion': token } : {};
    const body = opts.body === undefined ? null : JSON.stringify(opts.body);
    const res = await w.fetch(new Request(`https://powdog.example${path}`, { method, headers, body }), env);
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
  return { call, users, store, link, serviceToken };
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

  it('serves the phone page (#150) behind Access, never cached, with no script allowed', async () => {
    const { call, store } = setup();
    expect((await call('GET', '/', { token: null })).status).toBe(403);
    const empty = await call('GET', '/');
    expect(empty.status).toBe(503);
    expect(empty.text).toContain('No run stored yet');
    await store();
    const res = await call('GET', '/');
    expect(res).toMatchObject({ status: 200, cache: 'private, no-store' });
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
    // No script; images and the manifest only from its own address (the brand files, #156).
    expect(res.headers.get('content-security-policy')).toMatch(/^default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; manifest-src 'self';/);
    expect(res.headers.get('content-security-policy')).not.toContain('script-src');
    expect(res.text).toMatch(/^<!doctype html>/);
    expect(res.text).toContain('Run Sun 05:17 · 1 h ago');
  });

  it('answers 404 for other paths and 405 for other methods, before any sign-in check', async () => {
    const { call } = setup();
    expect((await call('GET', '/nope', { token: null })).status).toBe(404);
    expect((await call('POST', '/', { token: null })).status).toBe(405);
    expect((await call('POST', '/api/latest.json', { token: null })).status).toBe(405);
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
