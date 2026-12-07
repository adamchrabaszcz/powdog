import { describe, expect, it } from 'vitest';
import { MODES, type Mode, type Ranking, type Score } from '../core/scoring/index.ts';
import type { SharedRun } from '../core/store.ts';
import { fakeD1, fakeKV } from './fake-cloudflare.ts';
import { type Env, worker } from './index.ts';
import { MAX_BODY_BYTES, MAX_SKEW_MS, SIGNATURE_HEADER, TIMESTAMP_HEADER } from './ingest.ts';
import { signature } from './sign.ts';
import { LATEST_KEY } from './store.ts';

// POST /api/ingest (#75, ADR 0012) on the real migration SQL: outside Access, so the signature is the gate.

const KEY = 'test-ingest-key';
const NOW = Date.parse('2026-11-30T04:20:00Z');
const RUN_AT = '2026-11-30T04:17:00.000Z';

const gzip = async (value: unknown) => {
  const stream = new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('gzip'));
  return btoa(String.fromCharCode(...new Uint8Array(await new Response(stream).arrayBuffer())));
};
const score = (spotId: string, mode: Mode, value = 60): Score => ({
  spotId,
  date: '2026-11-30',
  mode,
  score: value,
  excluded: false,
  scoreIfAllowed: null,
  failedRules: 0,
  facts: 0,
  notes: 1,
  confidence: 'high',
  confidenceWhy: null,
  avalancheLevel: 'unknown',
  reasons: ['avalanche level not available: check the bulletin before going'],
});
const sharedRun = async (runAt = RUN_AT, value = 60): Promise<SharedRun> => ({
  runAt,
  ranking: Object.fromEntries(MODES.map((m) => [m, { '2026-11-30': [score('praded', m, value)] }])) as unknown as Ranking,
  spotNames: { praded: 'Praděd' },
  problems: [],
  history: [{ spotId: 'praded', gz: await gzip({ snowfall: [0, 1, 2] }) }],
});

const setup = (opts: { key?: string | undefined } = { key: KEY }) => {
  const { d1, sqlite } = fakeD1();
  const kv = fakeKV();
  const env: Env = { POWDOG: kv, DB: d1, ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com', ACCESS_AUD: 'test-aud' };
  if (opts.key !== undefined) env.INGEST_KEY = opts.key;
  // ntfy, as the Worker's outgoing fetch: records each alert's topic and title.
  const alerts: { topic: string; title: string }[] = [];
  const ntfy = (async (_url: string, init: RequestInit) => {
    alerts.push(JSON.parse(init.body as string) as { topic: string; title: string });
    return new Response('{}');
  }) as unknown as typeof fetch;
  const w = worker({ now: () => NOW, keys: () => async () => null, fetch: ntfy });
  const addUser = (topic: string) =>
    sqlite.prepare("INSERT INTO users (id, email, ntfy_topic, created_at) VALUES ('u1', 'rider@example.com', ?, '2026-11-30T00:00:00Z')").run(topic);
  const count = (table: string) => (sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  /** Posts a body signed with `key` at `at` (unix ms); `headers` override the signed ones. */
  const post = async (body: string, o: { key?: string; at?: number; headers?: Record<string, string> } = {}) => {
    const timestamp = String(Math.floor((o.at ?? NOW) / 1000));
    const headers: Record<string, string> = {
      // A Request built in a test has no Content-Length; the collector's fetch always sends one.
      'Content-Length': String(new TextEncoder().encode(body).byteLength),
      [TIMESTAMP_HEADER]: timestamp,
      [SIGNATURE_HEADER]: await signature(o.key ?? KEY, timestamp, body),
      ...o.headers,
    };
    for (const [k, v] of Object.entries(headers)) if (v === 'omit') delete headers[k];
    const res = await w.fetch(new Request('https://powdog.example/api/ingest', { method: 'POST', headers, body }), env);
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  return { post, count, kv, alerts, addUser, sqlite };
};

describe('POST /api/ingest', () => {
  it('stores a signed, whole run without any Access sign-in, and only once', async () => {
    const { post, count, kv } = setup();
    const body = JSON.stringify(await sharedRun());
    expect(await post(body)).toEqual({ status: 200, json: { result: 'stored' } });
    expect([count('runs'), count('forecast_history')]).toEqual([1, 1]);
    expect(JSON.parse(kv.data.get(LATEST_KEY)!).runAt).toBe(RUN_AT);
    // A replay, even freshly signed, changes nothing.
    expect(await post(body)).toEqual({ status: 200, json: { result: 'not-newer' } });
    expect([count('runs'), count('forecast_history')]).toEqual([1, 1]);
  });

  it('refuses a wrong key, a changed body, a missing or broken signature, and stores nothing', async () => {
    const { post, count } = setup();
    const body = JSON.stringify(await sharedRun());
    expect(await post(body, { key: 'other-key' })).toEqual({ status: 401, json: { error: 'bad signature' } });
    const sig = await signature(KEY, String(NOW / 1000), body);
    expect((await post(body.replace('Praděd', 'Fake'), { headers: { [SIGNATURE_HEADER]: sig } })).status).toBe(401);
    for (const s of ['', 'zz', sig.toUpperCase(), sig.slice(2)]) expect((await post(body, { headers: { [SIGNATURE_HEADER]: s } })).status).toBe(401);
    expect(count('runs')).toBe(0);
  });

  it('refuses a missing, old or future timestamp, even with a valid signature for it', async () => {
    const { post, count } = setup();
    const body = JSON.stringify(await sharedRun());
    expect((await post(body, { at: NOW - MAX_SKEW_MS - 1000 })).json).toEqual({ error: 'missing or stale timestamp' });
    expect((await post(body, { at: NOW + MAX_SKEW_MS + 1000 })).status).toBe(401);
    expect((await post(body, { headers: { [TIMESTAMP_HEADER]: '' } })).status).toBe(401);
    expect((await post(body, { headers: { [TIMESTAMP_HEADER]: '1e9' } })).status).toBe(401);
    expect((await post(body, { at: NOW - MAX_SKEW_MS + 1000 })).status).toBe(200);
    expect(count('runs')).toBe(1);
  });

  it('refuses a body over the size cap before checking its signature', async () => {
    const { post } = setup();
    expect(await post('x'.repeat(MAX_BODY_BYTES + 1))).toEqual({ status: 413, json: { error: 'run too large' } });
    // A small stated length doesn't let a bigger body through.
    expect((await post('x'.repeat(MAX_BODY_BYTES + 1), { headers: { 'Content-Length': '10' } })).status).toBe(413);
  });

  it('refuses a body without a stated length, so it is never read whole first', async () => {
    const { post } = setup();
    expect(await post(JSON.stringify(await sharedRun()), { headers: { 'Content-Length': 'omit' } })).toEqual({ status: 411, json: { error: 'Content-Length required' } });
  });

  it('refuses a partial run, signed or not, and stores nothing', async () => {
    const { post, count } = setup();
    const noDog = await sharedRun();
    delete (noDog.ranking as Partial<Ranking>).dog;
    expect(await post(JSON.stringify(noDog))).toEqual({ status: 400, json: { error: 'partial run: no days for dog' } });
    const noRows = { ...(await sharedRun()), history: [] };
    expect((await post(JSON.stringify(noRows))).json).toEqual({ error: 'partial run: no history row for praded' });
    const undecodable = { ...(await sharedRun()), history: [{ spotId: 'praded', gz: 'AAEC' }] };
    expect((await post(JSON.stringify(undecodable))).json).toEqual({ error: "partial run: the history row for praded isn't gzip" });
    expect((await post('{not json')).json).toEqual({ error: 'not JSON' });
    expect([count('runs'), count('forecast_history')]).toEqual([0, 0]);
  });

  it('refuses a run time ahead of the clock', async () => {
    const { post, count } = setup();
    expect((await post(JSON.stringify(await sharedRun('2026-12-01T00:00:00Z')))).json).toEqual({ error: 'Run time is ahead of the clock: 2026-12-01T00:00:00Z' });
    expect(count('runs')).toBe(0);
  });

  it('refuses everything while no key is set, and answers 405 to other methods', async () => {
    const { post } = setup({ key: undefined });
    expect((await post(JSON.stringify(await sharedRun()))).status).toBe(503);
    const res = await worker().fetch(new Request('https://powdog.example/api/ingest'), {} as Env);
    expect(res.status).toBe(405);
  });

  it('sends pick alerts for a stored run, none for a replay', async () => {
    const { post, alerts, addUser } = setup();
    addUser('topic-one');
    const body = JSON.stringify(await sharedRun(RUN_AT, 80));
    expect(await post(body)).toEqual({ status: 200, json: { result: 'stored' } });
    expect(alerts.map((a) => [a.topic, a.title])).toEqual([
      ['topic-one', '🚡 Mon 30 Nov: Praděd 80'],
      ['topic-one', '🏂 Mon 30 Nov: Praděd 80'],
      ['topic-one', '🐕 Mon 30 Nov: Praděd 80'],
    ]);
    expect((await post(body)).json).toEqual({ result: 'not-newer' });
    expect(alerts).toHaveLength(3);
  });

  it('sends a rising avalanche danger first, before any good news (#187)', async () => {
    const { post, alerts, addUser } = setup();
    addUser('topic-one');
    const base = await sharedRun(RUN_AT, 80);
    const risky: SharedRun = {
      ...base,
      ranking: Object.fromEntries(Object.entries(base.ranking).map(([m, byDate]) => [m, { '2026-11-30': byDate['2026-11-30']!.map((x) => ({ ...x, avalancheLevel: 3 })) }])) as unknown as Ranking,
      avalanche: { praded: { '2026-11-30': { level: 3, from: '2026-11-29T16:00:00Z', until: '2026-11-30T16:00:00Z', problems: [] } } },
    };
    expect(await post(JSON.stringify(risky))).toEqual({ status: 200, json: { result: 'stored' } });
    expect(alerts.map((a) => a.title)).toEqual(['⚠ Praděd: danger 3 Mon', '🚡 Mon 30 Nov: Praděd 80', '🏂 Mon 30 Nov: Praděd 80', '🐕 Mon 30 Nov: Praděd 80']);
  });

  it('still answers "stored" when the alert step fails: the run is in, the collector’s run doesn’t fail', async () => {
    const { post, count, alerts, sqlite } = setup();
    sqlite.exec('ALTER TABLE users RENAME TO users_gone'); // e.g. a migration not applied yet
    expect(await post(JSON.stringify(await sharedRun(RUN_AT, 80)))).toEqual({ status: 200, json: { result: 'stored' } });
    expect(count('runs')).toBe(1);
    expect(alerts).toEqual([]);
  });
});
