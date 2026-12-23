import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fakeD1 } from './fake-cloudflare.ts';
import { ISSUE_NUMBER, fakeGitHub, testAppKey } from './fake-github.ts';
import { suggestionsOf } from './spot-suggestions.ts';
import { suggestSpot } from './suggest.ts';

// The limits under requests at once (#274, ADR 0023): a slot is reserved in D1 before GitHub is asked.
//
// How the race is real here: the fake D1 runs each statement whole and at once (Node's SQLite is synchronous), as D1
// runs one statement at a time per database, so requests interleave only where the Worker awaits, the same places
// they interleave live. The fake GitHub answers each call after a real timer (`lag`), so every request started
// together has checked the limits before any is filed. Reading the counts first and writing after GitHub, all four
// would pass.

const NOW = Date.parse('2026-12-23T12:00:00Z');
const REPO = { owner: 'example-owner', name: 'powdog' };
const valid = { name: 'Hala Długa', country: 'PL', note: 'Touring' };
const late = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

let key: Awaited<ReturnType<typeof testAppKey>>;
beforeAll(async () => {
  key = await testAppKey();
});

const setup = (github: Parameters<typeof fakeGitHub>[0] = {}) => {
  const { d1, sqlite } = fakeD1();
  const gh = fakeGitHub({ lag: late, ...github });
  /** A made-up user, by a short name: their id. */
  const user = (name: string) => {
    sqlite.prepare("INSERT OR IGNORE INTO users (id, email, created_at) VALUES (?, ?, '2026-11-30T00:00:00Z')").run(name, `${name}@example.com`);
    return name;
  };
  /** A suggestion already there today: filed (an issue number) or pending (null). */
  const stored = (userId: string, issue: number | null) =>
    sqlite
      .prepare('INSERT INTO spot_suggestions (id, user_id, issue_number, spot_name, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), user(userId), issue, 'Earlier', new Date(NOW - 60_000).toISOString());
  const cfg = () => ({ appId: '123456', privateKey: key.pem, repo: REPO });
  const send = (userId: string, fetchFn = gh.fetchFn) => suggestSpot({ fetch: fetchFn, now: NOW }, d1, user(userId), cfg(), valid);
  const rows = () => sqlite.prepare('SELECT user_id, issue_number FROM spot_suggestions ORDER BY created_at, user_id').all() as { user_id: string; issue_number: number | null }[];
  return { d1, sqlite, gh, send, stored, rows };
};

const statuses = (answers: { status: number }[]) => answers.map((a) => a.status).sort();

describe('suggestSpot under requests at once', () => {
  it('lets exactly 3 of 4 from one user through, the 4th a 429 for the user’s limit', async () => {
    const s = setup();
    const answers = await Promise.all([1, 2, 3, 4].map(() => s.send('rider')));
    expect(statuses(answers)).toEqual([200, 200, 200, 429]);
    expect(answers.find((a) => a.status === 429)!.body).toMatchObject({ limit: 'user' });
    expect(s.gh.calls.filter((c) => c.url.endsWith('/issues'))).toHaveLength(3);
    expect(s.rows().map((r) => r.issue_number)).toEqual([ISSUE_NUMBER, ISSUE_NUMBER, ISSUE_NUMBER]);
  });

  it('keeps the day’s limit across users: with 8 filed today, 2 of 4 users at once get through', async () => {
    const s = setup();
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) s.stored(`earlier${n}`, n);
    const answers = await Promise.all(['ana', 'bo', 'cy', 'di'].map((u) => s.send(u)));
    expect(statuses(answers)).toEqual([200, 200, 429, 429]);
    for (const a of answers.filter((x) => x.status === 429)) expect(a.body).toMatchObject({ limit: 'day' });
    expect(s.rows()).toHaveLength(10);
  });

  it('gives the slot back when GitHub fails, so the same user’s retry isn’t refused by the limit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup();
    s.stored('rider', 1);
    s.stored('rider', 2);
    for (const github of [{ installationStatus: 500 }, { tokenStatus: 500 }, { issueStatus: 500 }]) {
      expect((await s.send('rider', fakeGitHub({ lag: late, ...github }).fetchFn)).status).toBe(502);
      expect(s.rows()).toHaveLength(2);
    }
    expect((await s.send('rider')).status).toBe(200);
    expect(s.rows()).toHaveLength(3);
    warn.mockRestore();
  });

  it('counts a pending row toward the limit, and never lists it', async () => {
    const s = setup();
    s.stored('rider', 1);
    s.stored('rider', 2);
    s.stored('rider', null);
    expect((await suggestionsOf(s.d1, 'rider')).map((x) => x.issue)).toEqual([2, 1]);
    expect(await s.send('rider')).toMatchObject({ status: 429, body: { limit: 'user' } });
  });

  it('answers 200 and keeps the row counting when storing the issue’s number fails, logging one line without values', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const s = setup();
    // D1 refusing only the UPDATE that sets the issue.
    const failing = {
      prepare: (sql: string) => {
        const stmt = s.d1.prepare(sql);
        if (!sql.startsWith('UPDATE spot_suggestions')) return stmt;
        return { bind: () => ({ run: () => Promise.reject(new Error('D1 down')) }) };
      },
    } as unknown as D1Database;
    s.sqlite.prepare("INSERT INTO users (id, email, created_at) VALUES ('rider', 'rider@example.com', '2026-11-30T00:00:00Z')").run();
    const answer = await suggestSpot({ fetch: s.gh.fetchFn, now: NOW }, failing, 'rider', { appId: '1', privateKey: key.pem, repo: REPO }, valid);
    expect(answer).toMatchObject({ status: 200, body: { issue: ISSUE_NUMBER } });
    expect(s.rows()).toEqual([{ user_id: 'rider', issue_number: null }]);
    expect(warn.mock.calls.map((c) => String(c[0]))).toEqual(["spot suggestion: the issue's number couldn't be stored"]);
    warn.mockRestore();
  });
});
