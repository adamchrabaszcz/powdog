// Test stand-ins for D1 and KV (#62): the real migration SQL runs in Node's built-in SQLite, so tests
// check the actual statements without a Cloudflare account; and for the API on Access groups (#270). Only the
// calls the Worker makes.

import { DatabaseSync } from 'node:sqlite';
import init from '../../migrations/0001_init.sql?raw';
import serviceTokens from '../../migrations/0002_service_tokens.sql?raw';
import ntfyTopic from '../../migrations/0003_user_ntfy_topic.sql?raw';
import userSettings from '../../migrations/0004_user_settings.sql?raw';
import accessRequests from '../../migrations/0005_access_requests.sql?raw';
import spotSuggestions from '../../migrations/0006_spot_suggestions.sql?raw';
import loopMarks from '../../migrations/0007_loop_marks.sql?raw';

const MIGRATIONS = [init, serviceTokens, ntfyTopic, userSettings, accessRequests, spotSuggestions, loopMarks];

/** D1 accepts `?1` used twice; Node's SQLite doesn't, so each `?N` becomes `?` with its value repeated. */
function statement(db: DatabaseSync, sql: string) {
  const order = [...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]) - 1);
  const stmt = db.prepare(sql.replace(/\?\d+/g, '?'));
  let values: unknown[] = [];
  const args = () => order.map((i) => values[i]);
  const self = {
    bind(...v: unknown[]) {
      values = v;
      return self;
    },
    async run() {
      return { success: true, meta: { changes: Number(stmt.run(...args()).changes) }, results: [] };
    },
    async first<T>() {
      return (stmt.get(...args()) ?? null) as T | null;
    },
    async all<T>() {
      return { success: true, meta: { changes: 0 }, results: stmt.all(...args()) as T[] };
    },
  };
  return self;
}

export function fakeD1(): { d1: D1Database; sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  for (const m of MIGRATIONS) sqlite.exec(m);
  const d1 = {
    prepare: (sql: string) => statement(sqlite, sql),
    // Like D1: every statement of a batch in one transaction.
    async batch(stmts: ReturnType<typeof statement>[]) {
      sqlite.exec('BEGIN');
      try {
        const results = [];
        for (const s of stmts) results.push(await s.run());
        sqlite.exec('COMMIT');
        return results;
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return { d1: d1 as unknown as D1Database, sqlite };
}

/** The Access group the fake Cloudflare API holds (#270): made up, its owner on example.com. */
export const FAKE_GROUP = {
  id: 'group-1',
  name: 'powdog users',
  include: [{ email: { email: 'owner@example.com' } }],
  exclude: [{ geo: { country_code: 'XX' } }],
  require: [],
  is_default: false,
  created_at: '2026-12-01T00:00:00Z',
};

/**
 * A stand-in for Cloudflare's API on Access groups (#270), holding one group (`group()`): a GET answers it as it
 * was when asked, after `lag` when given (a slow read, so two reads can overlap); a PUT replaces it whole, as
 * Cloudflare's does, and answers the new one. Each with the status asked for, in Cloudflare's envelope
 * (`success`, `errors`, `result`). Every call kept, its body parsed.
 */
export function fakeAccessApi(opts: { group?: unknown; getStatus?: number; putStatus?: number; lag?: () => Promise<void> } = {}) {
  const calls: { method: string; url: string; auth: string | null; body: unknown }[] = [];
  let group: unknown = structuredClone(opts.group ?? FAKE_GROUP);
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const auth = new Headers(init.headers).get('authorization');
    const body: unknown = init.body ? JSON.parse(init.body as string) : null;
    calls.push({ method, url, auth, body });
    const status = method === 'GET' ? (opts.getStatus ?? 200) : (opts.putStatus ?? 200);
    const ok = status < 400;
    const answer = (result: unknown) =>
      Response.json({ success: ok, errors: ok ? [] : [{ code: 10000, message: 'refused' }], messages: [], result: ok ? result : null }, { status });
    if (method === 'GET') {
      const seen = structuredClone(group);
      if (opts.lag) await opts.lag();
      return answer(seen);
    }
    if (ok) group = { ...(group as object), ...(body as object) };
    return answer(group);
  }) as unknown as typeof fetch;
  return { fetchFn, calls, group: () => group as typeof FAKE_GROUP };
}

/** `ttls` keeps each key's `expirationTtl` from its last put, so a test can check it; nothing expires. */
export function fakeKV(opts: { failPuts?: number } = {}): KVNamespace & { data: Map<string, string>; ttls: Map<string, number | undefined> } {
  const data = new Map<string, string>();
  const ttls = new Map<string, number | undefined>();
  let failPuts = opts.failPuts ?? 0;
  const kv = {
    data,
    ttls,
    async get(key: string, type?: string) {
      const v = data.get(key);
      return v === undefined ? null : type === 'json' ? JSON.parse(v) : v;
    },
    async put(key: string, value: string, options?: { expirationTtl?: number }) {
      if (failPuts > 0) {
        failPuts--;
        throw new Error('KV put failed');
      }
      data.set(key, value);
      ttls.set(key, options?.expirationTtl);
    },
    async delete(key: string) {
      data.delete(key);
      ttls.delete(key);
    },
  };
  return kv as unknown as KVNamespace & { data: Map<string, string>; ttls: Map<string, number | undefined> };
}
