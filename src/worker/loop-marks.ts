// The `loop_marks` table (#365, ADR 0026): who marked which tours loop ridden or reported a problem with it. A mark is
// set by one statement that checks the day's limits, so requests at once can't pass them together; a second of the
// same kind on the same loop replaces the first (a problem reopened). Scoped by user: a user reads and undoes their
// own only, others get counts. Never logged.

import type { CountRow, ListedReport, LoopMark, LoopRef, MarkKind, MarkLimits, OwnMark, SpotMarks } from '../core/loop-marks.ts';
import { shapeCounts } from '../core/loop-marks.ts';

// The limits' counts and the insert in one statement: D1 runs it whole, so no other request counts in between. A
// mark already there is replaced in place (its id kept), a problem opened again; at a limit nothing changes.
const SET =
  'INSERT INTO loop_marks (id, user_id, spot, mode, loop, kind, reason, note, month, line, created_at, closed_at) ' +
  'SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL ' +
  'WHERE (SELECT COUNT(*) FROM loop_marks WHERE user_id = ?2 AND created_at >= ?12) < ?13 ' +
  'AND (SELECT COUNT(*) FROM loop_marks WHERE created_at >= ?12) < ?14 ' +
  'ON CONFLICT (user_id, spot, mode, loop, kind) DO UPDATE SET reason = excluded.reason, note = excluded.note, month = excluded.month, ' +
  'line = excluded.line, created_at = excluded.created_at, closed_at = NULL';
const UNDO = 'DELETE FROM loop_marks WHERE user_id = ?1 AND spot = ?2 AND mode = ?3 AND loop = ?4 AND kind = ?5';
// Closed problems count no more; ridden marks always.
const COUNTS =
  "SELECT mode, loop, kind, reason, COUNT(*) AS n FROM loop_marks WHERE spot = ?1 AND (kind = 'ridden' OR closed_at IS NULL) GROUP BY mode, loop, kind, reason";
const MINE = "SELECT mode, loop, kind, reason, month FROM loop_marks WHERE user_id = ?1 AND spot = ?2 AND (kind = 'ridden' OR closed_at IS NULL)";
const MINE_SINCE = 'SELECT COUNT(*) AS n FROM loop_marks WHERE user_id = ?1 AND created_at >= ?2';
const ALL_SINCE = 'SELECT COUNT(*) AS n FROM loop_marks WHERE created_at >= ?1';
const OPEN = "SELECT id, spot, mode, loop, reason, note, created_at FROM loop_marks WHERE kind = 'problem' AND closed_at IS NULL ORDER BY created_at, id";
const DONE = "UPDATE loop_marks SET closed_at = ?2 WHERE id = ?1 AND kind = 'problem' AND closed_at IS NULL";

/** An open problem as stored: the admin's list's row before its spot's name and whether its loop is gone. */
export type OpenReport = Omit<ListedReport, 'spotName' | 'gone'>;

/**
 * Sets the user's mark while their marks and everyone's since `since` (ISO UTC) are under the limits, replacing their
 * mark of that kind on that loop: whether it was written (false: a limit is reached and nothing changed).
 */
export async function setMark(db: D1Database, userId: string, mark: LoopMark, now: number, since: string, limits: MarkLimits): Promise<boolean> {
  const { meta } = await db
    .prepare(SET)
    .bind(crypto.randomUUID(), userId, mark.spot, mark.mode, mark.loop, mark.kind, mark.reason, mark.note, mark.month, JSON.stringify(mark.line), new Date(now).toISOString(), since, limits.perUserPerDay, limits.perDay)
    .run();
  return meta.changes === 1;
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

/** The user's marks and everyone's since `since` (ISO UTC): which limit a refused mark hit. */
export async function marksSince(db: D1Database, userId: string, since: string): Promise<{ mine: number; all: number }> {
  const mine = await db.prepare(MINE_SINCE).bind(userId, since).first<{ n: number }>();
  const all = await db.prepare(ALL_SINCE).bind(since).first<{ n: number }>();
  return { mine: mine?.n ?? 0, all: all?.n ?? 0 };
}

/** Every open problem, oldest first, for the admin. */
export async function openReports(db: D1Database): Promise<OpenReport[]> {
  const { results } = await db.prepare(OPEN).all<{ id: string; spot: string; mode: OpenReport['mode']; loop: string; reason: string; note: string | null; created_at: string }>();
  return results.map((r) => ({ id: r.id, spot: r.spot, mode: r.mode, loop: r.loop, reason: r.reason, note: r.note, createdAt: r.created_at }));
}

/** The admin's Done: closes an open problem; whether there was one by that id. */
export async function closeReport(db: D1Database, id: string, now: number): Promise<boolean> {
  const { meta } = await db.prepare(DONE).bind(id, new Date(now).toISOString()).run();
  return meta.changes === 1;
}
