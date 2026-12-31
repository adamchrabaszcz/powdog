import { describe, expect, it } from 'vitest';
import type { LoopMark } from '../core/loop-marks.ts';
import { fakeD1 } from './fake-cloudflare.ts';
import { closeReport, marksOf, marksOn, openReports, setMark, undoMark } from './loop-marks.ts';

// The `loop_marks` table and its day counter (#365, ADR 0026) on the real migration SQL: made-up users and loops.

const NOW = Date.parse('2026-12-31T12:00:00Z');
const DAY = '2026-12-31';
const LIMITS = { perUserPerDay: 30, perDay: 300 };
const LINE: [number, number][] = [[17.23, 50.08], [17.235, 50.075]];

const ridden = (loop = 'Example Peak N', month: string | null = null): LoopMark => ({ spot: 'praded', mode: 'split', loop, kind: 'ridden', reason: null, note: null, month, line: LINE });
const problem = (reason: LoopMark['reason'], note: string | null = null, loop = 'Example Peak N'): LoopMark => ({ spot: 'praded', mode: 'split', loop, kind: 'problem', reason, note, month: null, line: LINE });

const setup = () => {
  const { d1, sqlite } = fakeD1();
  const user = (id: string) => {
    sqlite.prepare("INSERT OR IGNORE INTO users (id, email, created_at) VALUES (?, ?, '2026-11-30T00:00:00Z')").run(id, `${id}@example.com`);
    return id;
  };
  const set = (userId: string, mark: LoopMark, now = NOW, limits = LIMITS) => setMark(d1, user(userId), mark, now, limits);
  const undo = (userId: string, mark: LoopMark) => undoMark(d1, userId, { spot: mark.spot, mode: mark.mode, loop: mark.loop, kind: mark.kind });
  const rows = () => sqlite.prepare('SELECT user_id, kind, reason, note, month, line, closed_at FROM loop_marks ORDER BY user_id, kind').all();
  const counts = () => sqlite.prepare('SELECT user_id, day, n FROM loop_mark_counts ORDER BY user_id, day').all();
  return { d1, sqlite, user, set, undo, rows, counts };
};

describe('loop marks in D1', () => {
  it('keeps one ridden mark per user per loop: a second replaces the first, undo removes it', async () => {
    const s = setup();
    expect(await s.set('ana', ridden())).toBe(true);
    expect(await s.set('ana', ridden('Example Peak N', '2026-12'))).toBe(true);
    expect(s.rows()).toEqual([{ user_id: 'ana', kind: 'ridden', reason: null, note: null, month: '2026-12', line: JSON.stringify(LINE), closed_at: null }]);
    await undoMark(s.d1, 'ana', { spot: 'praded', mode: 'split', loop: 'Example Peak N', kind: 'ridden' });
    expect(s.rows()).toEqual([]);
  });

  it('keeps one problem per user per loop beside the ridden mark: a new one replaces it and opens it again', async () => {
    const s = setup();
    await s.set('ana', ridden());
    await s.set('ana', problem('other', 'first'));
    const { id } = (await openReports(s.d1))[0]!;
    expect(await closeReport(s.d1, id, NOW)).toBe(true);
    expect(await openReports(s.d1)).toEqual([]);
    await s.set('ana', problem('way-up', 'second'));
    expect(await openReports(s.d1)).toEqual([{ id, spot: 'praded', mode: 'split', loop: 'Example Peak N', reason: 'way-up', note: 'second', createdAt: new Date(NOW).toISOString() }]);
    expect(s.rows()).toHaveLength(2);
  });

  it('scopes by user: one user’s undo never touches another’s mark, and each sees only their own', async () => {
    const s = setup();
    await s.set('ana', ridden());
    await s.set('bo', ridden());
    await s.set('bo', problem('dangerous'));
    await undoMark(s.d1, 'ana', { spot: 'praded', mode: 'split', loop: 'Example Peak N', kind: 'problem' });
    expect(s.rows()).toHaveLength(3);
    const anas = await marksOf(s.d1, 'ana', 'praded');
    expect(anas.mine).toEqual([{ mode: 'split', loop: 'Example Peak N', kind: 'ridden', reason: null, month: null }]);
    expect(JSON.parse(JSON.stringify(anas.counts))).toEqual({ split: { 'Example Peak N': { ridden: 2, problems: { dangerous: 1 } } } });
    // the counts carry no user, note or date
    expect(JSON.stringify(anas)).not.toMatch(/bo|example\.com|2026-12-31/);
  });

  it('counts closed problems no more, for anyone, the reporter too; ridden marks always', async () => {
    const s = setup();
    await s.set('ana', problem('no-way-through'));
    await s.set('bo', problem('no-way-through'));
    await s.set('bo', ridden());
    const anas = (s.sqlite.prepare("SELECT id FROM loop_marks WHERE user_id = 'ana'").get() as { id: string }).id;
    expect(await closeReport(s.d1, anas, NOW)).toBe(true);
    expect(await closeReport(s.d1, anas, NOW)).toBe(false);
    const marks = await marksOf(s.d1, 'ana', 'praded');
    expect(JSON.parse(JSON.stringify(marks.counts))).toEqual({ split: { 'Example Peak N': { ridden: 1, problems: { 'no-way-through': 1 } } } });
    expect(marks.mine).toEqual([]);
  });

  it('reads one spot only', async () => {
    const s = setup();
    await s.set('ana', { ...ridden(), spot: 'snezka' });
    expect(await marksOf(s.d1, 'ana', 'praded')).toEqual({ counts: {}, mine: [] });
  });

  it('closes only an open problem, never a ridden mark', async () => {
    const s = setup();
    await s.set('ana', ridden());
    const id = (s.sqlite.prepare('SELECT id FROM loop_marks').get() as { id: string }).id;
    expect(await closeReport(s.d1, id, NOW)).toBe(false);
    expect(await closeReport(s.d1, 'no-such-id', NOW)).toBe(false);
  });

  it('holds the limits under marks at once: a user’s own, then everyone’s, ridden and problems together; yesterday’s don’t count', async () => {
    const s = setup();
    const limits = { perUserPerDay: 3, perDay: 5 };
    await s.set('ana', ridden('Old'), NOW - 13 * 3_600_000, { perUserPerDay: 99, perDay: 99 });
    const mine = await Promise.all(['A', 'B', 'C', 'D'].map((loop, k) => s.set('ana', k % 2 ? ridden(loop) : problem('other', null, loop), NOW, limits)));
    expect(mine.filter(Boolean)).toHaveLength(3);
    expect(await marksOn(s.d1, 'ana', DAY)).toEqual({ mine: 3, all: 3 });
    const all = await Promise.all(['bo', 'cy', 'di'].map((u) => s.set(u, ridden(), NOW, limits)));
    expect(all.filter(Boolean)).toHaveLength(2);
    expect(await marksOn(s.d1, 'di', DAY)).toEqual({ mine: 0, all: 5 });
    expect(s.counts()).toEqual([
      { user_id: 'ana', day: '2026-12-30', n: 1 },
      { user_id: 'ana', day: DAY, n: 3 },
      { user_id: 'bo', day: DAY, n: 1 },
      { user_id: 'cy', day: DAY, n: 1 },
    ]);
  });

  it('lets two marks at once at the user’s last slot through as one, the other changing nothing', async () => {
    const s = setup();
    const limits = { perUserPerDay: 2, perDay: 300 };
    await s.set('ana', ridden('A'), NOW, limits);
    const both = await Promise.all([s.set('ana', ridden('B'), NOW, limits), s.set('ana', problem('other', null, 'B'), NOW, limits)]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(s.rows()).toHaveLength(2);
    expect(s.counts()).toEqual([{ user_id: 'ana', day: DAY, n: 2 }]);
  });

  it('counts every set, a replacing one too, and an undo takes none back: undoing and sending again hits the limit', async () => {
    const s = setup();
    const limits = { perUserPerDay: 3, perDay: 300 };
    for (let k = 0; k < 3; k++) {
      expect(await s.set('ana', problem('dangerous'), NOW, limits)).toBe(true);
      await s.undo('ana', problem('dangerous'));
    }
    expect(s.rows()).toEqual([]);
    expect(await s.set('ana', problem('dangerous'), NOW, limits)).toBe(false);
    expect(await marksOn(s.d1, 'ana', DAY)).toEqual({ mine: 3, all: 3 });
    // replacing counts as well: a month added to a ridden mark is one more
    const t = setup();
    for (const month of [null, '2026-11', '2026-12']) expect(await t.set('bo', ridden('Example Peak N', month), NOW, limits)).toBe(true);
    expect(await t.set('bo', ridden('Example Peak N', '2026-10'), NOW, limits)).toBe(false);
    expect(t.rows()).toHaveLength(1);
  });

  it('clears the note with the admin’s Done, keeping the reason, and counts nothing for it', async () => {
    const s = setup();
    await s.set('ana', problem('other', 'Fence at 1200 m'));
    await closeReport(s.d1, (await openReports(s.d1))[0]!.id, NOW);
    expect(s.rows()).toEqual([{ user_id: 'ana', kind: 'problem', reason: 'other', note: null, month: null, line: JSON.stringify(LINE), closed_at: new Date(NOW).toISOString() }]);
    expect(s.counts()).toEqual([{ user_id: 'ana', day: DAY, n: 1 }]);
  });

  it('goes with the account, the day counter too', async () => {
    const s = setup();
    await s.set('ana', ridden());
    await s.set('ana', problem('closed', 'gate'));
    await s.set('bo', ridden());
    s.sqlite.exec('PRAGMA foreign_keys = ON');
    s.sqlite.prepare("DELETE FROM users WHERE id = 'ana'").run();
    expect(s.rows()).toEqual([{ user_id: 'bo', kind: 'ridden', reason: null, note: null, month: null, line: JSON.stringify(LINE), closed_at: null }]);
    expect(s.counts()).toEqual([{ user_id: 'bo', day: DAY, n: 1 }]);
  });
});
