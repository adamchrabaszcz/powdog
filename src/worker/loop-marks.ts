// The `loop_marks` table and its day counter `loop_mark_counts` (#365, ADR 0026): who marked which tours loop ridden or
// reported a problem with it, and how many marks each user set per UTC day. A mark is set by one statement that checks
// the day's limits against the counter; the migration's triggers raise the counter inside that same statement, so
// requests at once can't pass the limits together, and an undo lowers nothing, so undoing and sending again can't get
// round them. A second mark of the same kind on the same loop replaces the first (a problem reopened). Scoped by
// user: a user reads and undoes their own only, others get counts. Never logged.

import type { CountRow, ListedReport, LoopMark, LoopRef, MarkKind, MarkLimits, OwnMark, SpotMarks } from '../core/loop-marks.ts';
import { shapeCounts } from '../core/loop-marks.ts';

// The limits' check and the write in one statement, and the counter raised by its triggers within it: D1 runs a
// statement whole, so no other request reads the counts in between. Chosen over a batch of a guarded counter raise
// and a write guarded by "the counter was raised", which would rest on SQL's `changes()` carrying over from one of a
// batch's statements to the next. A mark already there is replaced in place (its id kept), a problem opened again; at a limit nothing
// changes, the counter neither.
const SET =
  'INSERT INTO loop_marks (id, user_id, spot, mode, loop, kind, reason, note, month, line, created_at, closed_at) ' +
  'SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL ' +
  'WHERE COALESCE((SELECT n FROM loop_mark_counts WHERE user_id = ?2 AND day = ?12), 0) < ?13 ' +
  'AND COALESCE((SELECT SUM(n) FROM loop_mark_counts WHERE day = ?12), 0) < ?14 ' +
  'ON CONFLICT (user_id, spot, mode, loop, kind) DO UPDATE SET reason = excluded.reason, note = excluded.note, month = excluded.month, ' +
  'line = excluded.line, created_at = excluded.created_at, closed_at = NULL';
const UNDO = 'DELETE FROM loop_marks WHERE user_id = ?1 AND spot = ?2 AND mode = ?3 AND loop = ?4 AND kind = ?5';
// Closed problems count no more; ridden marks always.
const COUNTS =
  "SELECT mode, loop, kind, reason, COUNT(*) AS n FROM loop_marks WHERE spot = ?1 AND (kind = 'ridden' OR closed_at IS NULL) GROUP BY mode, loop, kind, reason";
const MINE = "SELECT mode, loop, kind, reason, month FROM loop_marks WHERE user_id = ?1 AND spot = ?2 AND (kind = 'ridden' OR closed_at IS NULL)";
const MINE_ON = 'SELECT COALESCE(SUM(n), 0) AS n FROM loop_mark_counts WHERE user_id = ?1 AND day = ?2';
const ALL_ON = 'SELECT COALESCE(SUM(n), 0) AS n FROM loop_mark_counts WHERE day = ?1';
const OPEN = "SELECT id, spot, mode, loop, reason, note, created_at FROM loop_marks WHERE kind = 'problem' AND closed_at IS NULL ORDER BY created_at, id";
const DONE = "UPDATE loop_marks SET closed_at = ?2, note = NULL WHERE id = ?1 AND kind = 'problem' AND closed_at IS NULL";

/** An open problem as stored: the admin's list's row before its spot's name and whether its loop is gone. */
export type OpenReport = Omit<ListedReport, 'spotName' | 'gone'>;

/** `now`'s UTC day, YYYY-MM-DD, as the counter keeps it (the triggers take it from `created_at`, the same way). */
export const utcDay = (now: number) => new Date(now).toISOString().slice(0, 10);

/**
 * Sets the user's mark while their marks and everyone's set on `now`'s UTC day are under the limits, replacing their
 * mark of that kind on that loop and counting one more for the user: whether it was written (false: a limit is
 * reached and nothing changed).
 */
export async function setMark(db: D1Database, userId: string, mark: LoopMark, now: number, limits: MarkLimits): Promise<boolean> {
  const { meta } = await db
    .prepare(SET)
    .bind(crypto.randomUUID(), userId, mark.spot, mark.mode, mark.loop, mark.kind, mark.reason, mark.note, mark.month, JSON.stringify(mark.line), new Date(now).toISOString(), utcDay(now), limits.perUserPerDay, limits.perDay)
    .run();
  // refused, nothing at all is written; written, the mark's row (and, should a count include them, the triggers')
  return (meta.changes ?? 0) > 0;
}

/** Deletes the user's own mark of that kind on that loop; none there changes nothing. */
export async function undoMark(db: D1Database, userId: string, ref: LoopRef & { kind: MarkKind }): Promise<void> {
  await db.prepare(UNDO).bind(userId, ref.spot, ref.mode, ref.loop, ref.kind).run();
}

/** A spot's marks for the map, in two queries: everyone's counts (open problems only) and the user's own. */
export async function marksOf(db: D1Database, userId: string, spot: string): Promise<SpotMarks> {
  const counts = await db.prepare(COUNTS).bind(spot).all<CountRow>();
  const mine = await db.prepare(MINE).bind(userId, spot).all<OwnMark>();
  return { counts: shapeCounts(counts.results), mine: mine.results.map((m) => ({ mode: m.mode, loop: m.loop, kind: m.kind, reason: m.reason, month: m.month })) };
}

/** The user's and everyone's marks set on a UTC day (YYYY-MM-DD), undone ones too: which limit a refused mark hit. */
export async function marksOn(db: D1Database, userId: string, day: string): Promise<{ mine: number; all: number }> {
  const mine = await db.prepare(MINE_ON).bind(userId, day).first<{ n: number }>();
  const all = await db.prepare(ALL_ON).bind(day).first<{ n: number }>();
  return { mine: mine?.n ?? 0, all: all?.n ?? 0 };
}

/** Every open problem, oldest first, for the admin. */
export async function openReports(db: D1Database): Promise<OpenReport[]> {
  const { results } = await db.prepare(OPEN).all<{ id: string; spot: string; mode: OpenReport['mode']; loop: string; reason: string; note: string | null; created_at: string }>();
  return results.map((r) => ({ id: r.id, spot: r.spot, mode: r.mode, loop: r.loop, reason: r.reason, note: r.note, createdAt: r.created_at }));
}

/**
 * The admin's Done: closes an open problem and clears its note (its sender can't reach Undo once it's closed), the
 * reason kept; whether there was one by that id.
 */
export async function closeReport(db: D1Database, id: string, now: number): Promise<boolean> {
  const { meta } = await db.prepare(DONE).bind(id, new Date(now).toISOString()).run();
  return meta.changes === 1;
}
