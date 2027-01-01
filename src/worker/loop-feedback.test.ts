import { beforeAll, describe, expect, it, vi } from 'vitest';
import catalogue from '../../config/spots.json' with { type: 'json' };
import type { Catalogue } from '../core/spots.ts';
import type { ToursNames } from '../core/tours-names.ts';
import { CFG, testTeam } from './access-fixture.ts';
import { fakeD1, fakeKV } from './fake-cloudflare.ts';
import { type Env, worker } from './index.ts';

// The loop marks' routes (#365, ADR 0026) on a fake env: the real migration SQL, a made-up Access team, ntfy kept.

const ORIGIN = 'https://powdog.example';
const NOW = Date.parse('2026-12-31T12:00:00Z');
const ADMIN = 'admin@example.com';
const TOPIC = 'owner-topic-x7k2';
const praded = (catalogue as Catalogue).spots.find((s) => s.id === 'praded')!;
const LINE = [[praded.lon, praded.lat], [Math.round((praded.lon + 0.005) * 1e5) / 1e5, Math.round((praded.lat - 0.004) * 1e5) / 1e5]];
const NAMES: ToursNames = { version: 2, spots: { praded: [{ mode: 'split', name: 'Example Peak N', side: 'N', line: LINE as [number, number][] }] } };
const ridden = { spot: 'praded', mode: 'split', loop: 'Example Peak N', kind: 'ridden', line: LINE };
const problem = { spot: 'praded', mode: 'split', loop: 'Example Peak N', kind: 'problem', reason: 'dangerous', note: 'Secret <note> by a rider', line: LINE };

let team: Awaited<ReturnType<typeof testTeam>>;
beforeAll(async () => {
  team = await testTeam();
});

const setup = (env: Partial<Env> = {}) => {
  const { d1, sqlite } = fakeD1();
  const ntfy: Record<string, unknown>[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    ntfy.push(JSON.parse(init.body as string) as Record<string, unknown>);
    return new Response('{}');
  }) as unknown as typeof fetch;
  const full: Env = { POWDOG: fakeKV(), DB: d1, ACCESS_TEAM_DOMAIN: CFG.teamDomain, ACCESS_AUD: CFG.aud, NTFY_TOPIC: TOPIC, ADMIN_EMAIL: ADMIN, ...env };
  const w = worker({ now: () => NOW, keys: () => team.keyFor, fetch: fetchFn, toursNames: NAMES });
  const call = async (method: string, path: string, opts: { email?: string; token?: string | null; body?: unknown; origin?: string | null } = {}) => {
    const token = opts.token === undefined ? await team.token(NOW, opts.email ? { email: opts.email } : {}) : opts.token;
    const headers: Record<string, string> = token ? { 'Cf-Access-Jwt-Assertion': token } : {};
    if (method !== 'GET') {
      headers['Content-Type'] = 'application/json';
      const origin = opts.origin === undefined ? ORIGIN : opts.origin;
      if (origin) headers['Origin'] = origin;
    }
    const res = await w.fetch(new Request(`${ORIGIN}${path}`, { method, headers, body: opts.body === undefined ? null : JSON.stringify(opts.body) }), full);
    const text = await res.text();
    const json = res.headers.get('content-type')?.startsWith('application/json') ? (JSON.parse(text) as Record<string, unknown>) : {};
    return { status: res.status, text, json, cache: res.headers.get('cache-control') };
  };
  const rows = () => sqlite.prepare('SELECT kind, reason, note, closed_at FROM loop_marks ORDER BY kind').all();
  return { call, rows, ntfy, sqlite };
};

describe('a user’s loop marks at /api/me/loop-marks', () => {
  it('needs a sign-in, and the person’s browser, the page’s own Origin and JSON for a write', async () => {
    const s = setup();
    expect((await s.call('GET', '/api/me/loop-marks?spot=praded', { token: null })).status).toBe(403);
    expect((await s.call('PUT', '/api/me/loop-marks', { body: ridden, token: null })).status).toBe(403);
    expect((await s.call('PUT', '/api/me/loop-marks', { body: ridden, origin: 'https://other.example' })).status).toBe(403);
    expect((await s.call('DELETE', '/api/me/loop-marks', { body: ridden, origin: null })).status).toBe(403);
    // the rider's user row is there from the calls above
    s.sqlite.prepare("INSERT INTO service_tokens (client_id, user_id, label, created_at) SELECT 'menubar.access', id, 'menu bar', '2026-11-30T00:00:00Z' FROM users WHERE email = 'rider@example.com'").run();
    const token = await team.token(NOW, { email: undefined, common_name: 'menubar.access' });
    expect(await s.call('PUT', '/api/me/loop-marks', { body: ridden, token })).toMatchObject({ status: 403, json: { error: 'a service token can only read' } });
    expect(s.rows()).toEqual([]);
  });

  it('marks a loop ridden and undoes it, answering the spot’s counts and the user’s own marks, never cached', async () => {
    const s = setup();
    const set = await s.call('PUT', '/api/me/loop-marks', { body: { ...ridden, month: '2026-12' } });
    expect(set).toMatchObject({ status: 200, cache: 'private, no-store' });
    expect(set.json).toEqual({ counts: { split: { 'Example Peak N': { ridden: 1, problems: {} } } }, mine: [{ mode: 'split', loop: 'Example Peak N', kind: 'ridden', reason: null, month: '2026-12' }] });
    // another rider sees the count, not the month or anyone's mark
    const other = await s.call('GET', '/api/me/loop-marks?spot=praded', { email: 'other@example.com' });
    expect(other.json).toEqual({ counts: { split: { 'Example Peak N': { ridden: 1, problems: {} } } }, mine: [] });
    const undone = await s.call('DELETE', '/api/me/loop-marks', { body: { spot: 'praded', mode: 'split', loop: 'Example Peak N', kind: 'ridden' } });
    expect(undone).toMatchObject({ status: 200, json: { counts: {}, mine: [] } });
    expect(s.rows()).toEqual([]);
  });

  it('refuses bad input by its field, a spot outside the catalogue too, storing nothing', async () => {
    const s = setup();
    expect(await s.call('GET', '/api/me/loop-marks?spot=nowhere')).toMatchObject({ status: 400, json: { error: 'spot: a catalogue spot’s id' } });
    expect(await s.call('GET', '/api/me/loop-marks')).toMatchObject({ status: 400 });
    const bad = await s.call('PUT', '/api/me/loop-marks', { body: { ...problem, reason: '<b>boring</b>' } });
    expect(bad.status).toBe(400);
    expect(bad.text).not.toContain('boring');
    expect((await s.call('PUT', '/api/me/loop-marks', { body: { ...ridden, line: [[0, 0], [0, 0.001]] } })).json.error).toMatch(/^line: /);
    expect((await s.call('PUT', '/api/me/loop-marks', { body: 'nope' })).status).toBe(400);
    expect((await s.call('DELETE', '/api/me/loop-marks', { body: { ...ridden } })).status).toBe(400);
    expect(s.rows()).toEqual([]);
    expect(s.ntfy).toEqual([]);
  });

  it('takes 30 marks a user a day, undone ones too: undoing and sending again the 31st time is a 429 saying so, with no message', async () => {
    const s = setup();
    const undo = { spot: 'praded', mode: 'split', loop: 'Example Peak N', kind: 'problem' };
    for (let k = 0; k < 30; k++) {
      expect((await s.call('PUT', '/api/me/loop-marks', { body: problem })).status).toBe(200);
      expect((await s.call('DELETE', '/api/me/loop-marks', { body: undo })).status).toBe(200);
    }
    expect(s.ntfy).toHaveLength(30);
    expect(await s.call('PUT', '/api/me/loop-marks', { body: problem })).toMatchObject({ status: 429, json: { limit: 'user', error: 'you’ve marked 30 loops today: try again tomorrow' } });
    expect(s.rows()).toEqual([]);
    expect(s.ntfy).toHaveLength(30);
  });

  it('takes a mark only for one of the live build’s loops, but undoes a mark on any name, so a gone loop’s can go', async () => {
    const s = setup();
    for (const body of [{ ...ridden, loop: 'Not A Loop <x>' }, { ...ridden, mode: 'lift' }, { ...problem, loop: 'Gone Loop W' }]) {
      const res = await s.call('PUT', '/api/me/loop-marks', { body });
      expect(res).toMatchObject({ status: 400, json: { error: 'loop: no such loop in the spot’s live build' } });
      expect(res.text).not.toMatch(/Not A Loop|Gone Loop/);
    }
    expect(s.rows()).toEqual([]);
    expect(s.ntfy).toEqual([]);
    // a mark left from an earlier build, its loop gone
    s.sqlite
      .prepare("INSERT INTO loop_marks (id, user_id, spot, mode, loop, kind, line, created_at) SELECT 'old', id, 'praded', 'split', 'Gone Loop W', 'ridden', '[]', '2026-12-01T00:00:00.000Z' FROM users WHERE email = 'rider@example.com'")
      .run();
    expect((await s.call('DELETE', '/api/me/loop-marks', { body: { spot: 'praded', mode: 'split', loop: 'Gone Loop W', kind: 'ridden' } })).status).toBe(200);
    expect(s.rows()).toEqual([]);
  });

  it('tells the admin of each problem once by ntfy: the spot, the loop and the reason, never the note or the user', async () => {
    const s = setup();
    expect((await s.call('PUT', '/api/me/loop-marks', { body: problem })).json).toMatchObject({ counts: { split: { 'Example Peak N': { ridden: 0, problems: { dangerous: 1 } } } } });
    expect((await s.call('PUT', '/api/me/loop-marks', { body: ridden })).status).toBe(200);
    expect(s.ntfy).toEqual([{ topic: TOPIC, title: '⚑ A loop has a problem', message: 'Praděd · Example Peak N (split): dangerous', priority: 3, click: `${ORIGIN}/app/requests` }]);
    expect(JSON.stringify(s.ntfy)).not.toMatch(/Secret|rider|example\.com/);
    // without the admin's topic nothing is sent, the problem still stored
    const quiet = setup({ NTFY_TOPIC: '' });
    expect((await quiet.call('PUT', '/api/me/loop-marks', { body: problem })).status).toBe(200);
    expect(quiet.ntfy).toEqual([]);
  });

  it('still stores a problem when ntfy fails, logging one line without values', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { d1 } = fakeD1();
    const failing = (async () => new Response('no', { status: 500 })) as unknown as typeof fetch;
    const w = worker({ now: () => NOW, keys: () => team.keyFor, fetch: failing, toursNames: NAMES });
    const res = await w.fetch(
      new Request(`${ORIGIN}/api/me/loop-marks`, { method: 'PUT', headers: { 'Cf-Access-Jwt-Assertion': await team.token(NOW), Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify(problem) }),
      { POWDOG: fakeKV(), DB: d1, ACCESS_TEAM_DOMAIN: CFG.teamDomain, ACCESS_AUD: CFG.aud, NTFY_TOPIC: TOPIC },
    );
    expect(res.status).toBe(200);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(['loop problem: ntfy failed']);
    warn.mockRestore();
  });
});

describe('the admin’s loop problems at /api/admin/loop-reports', () => {
  it('is the admin’s only: anyone else gets a 404', async () => {
    const s = setup();
    expect((await s.call('GET', '/api/admin/loop-reports')).status).toBe(404);
    expect((await s.call('PUT', '/api/admin/loop-reports', { body: { id: 'x' } })).status).toBe(404);
    expect((await s.call('GET', '/api/admin/loop-reports', { token: null })).status).toBe(403);
    expect((await setup({ ADMIN_EMAIL: '' }).call('GET', '/api/admin/loop-reports', { email: ADMIN })).status).toBe(404);
  });

  it('lists open problems with the spot, mode, loop, reason, note and when, and whether the loop is gone; Done closes one', async () => {
    const s = setup();
    await s.call('PUT', '/api/me/loop-marks', { body: problem });
    // a problem sent on an earlier build, its loop gone from this one
    s.sqlite.prepare("INSERT INTO users (id, email, created_at) VALUES ('other', 'other@example.com', '2026-11-30T00:00:00Z')").run();
    s.sqlite
      .prepare("INSERT INTO loop_marks (id, user_id, spot, mode, loop, kind, reason, line, created_at) VALUES ('old', 'other', 'praded', 'split', 'Gone Loop W', 'problem', 'other', '[]', ?)")
      .run(new Date(NOW).toISOString());
    const list = await s.call('GET', '/api/admin/loop-reports', { email: ADMIN });
    // sent in the same instant: oldest first, then by id, so sorted by loop here
    const reports = (list.json.reports as { id: string; loop: string }[]).sort((a, b) => a.loop.localeCompare(b.loop));
    expect(reports).toEqual([
      { id: reports[0]!.id, spot: 'praded', spotName: 'Praděd', mode: 'split', loop: 'Example Peak N', reason: 'dangerous', note: 'Secret <note> by a rider', createdAt: new Date(NOW).toISOString(), gone: false },
      { id: reports[1]!.id, spot: 'praded', spotName: 'Praděd', mode: 'split', loop: 'Gone Loop W', reason: 'other', note: null, createdAt: new Date(NOW).toISOString(), gone: true },
    ]);
    expect(list.text).not.toContain('example.com');
    // the page lists them too, escaped
    const page = await s.call('GET', '/app/requests', { email: ADMIN });
    expect(page.text).toContain('<span class="note">Secret &lt;note&gt; by a rider</span>');
    expect(page.text).toContain('<span class="gone">loop gone</span>');
    expect(await s.call('PUT', '/api/admin/loop-reports', { email: ADMIN, body: { id: reports[0]!.id } })).toMatchObject({ status: 200, json: { done: reports[0]!.id } });
    // closed: its note cleared, its reason kept
    expect(s.rows()).toContainEqual({ kind: 'problem', reason: 'dangerous', note: null, closed_at: new Date(NOW).toISOString() });
    expect(await s.call('PUT', '/api/admin/loop-reports', { email: ADMIN, body: { id: reports[0]!.id } })).toMatchObject({ status: 404 });
    expect(await s.call('PUT', '/api/admin/loop-reports', { email: ADMIN, body: {} })).toMatchObject({ status: 400 });
    // closed: off the list and out of the map's chips
    expect(((await s.call('GET', '/api/admin/loop-reports', { email: ADMIN })).json.reports as unknown[]).length).toBe(1);
    expect((await s.call('GET', '/api/me/loop-marks?spot=praded')).json.counts).toEqual({ split: { 'Gone Loop W': { ridden: 0, problems: { other: 1 } } } });
  });
});
