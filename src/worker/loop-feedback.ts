// Feedback on tours loops (#365, ADR 0026): the routes' work behind the router's sign-in, Origin and media type
// checks. Decisions are core's (`loop-marks.ts`); this reads and writes D1 and says what the admin is told. Logged
// without values: no user, loop name or note.

import { DEFAULT_MARK_LIMITS, type ListedReport, type MarkLimits, type MarkSpot, loopGone, markLimit, parseMark, parseReportDone, parseUndo, problemLabel } from '../core/loop-marks.ts';
import type { ToursNames } from '../core/tours-names.ts';
import { closeReport, marksOf, marksOn, openReports, setMark, undoMark, utcDay } from './loop-marks.ts';

type Answer = { status: number; body: unknown };

/** A new problem, for the admin's message: the spot's and the loop's names and the reason, never the note or the user. */
export interface ProblemNotice {
  spot: string;
  loop: string;
  mode: string;
  reason: string;
}

/** The admin's ntfy message about a new problem: plain words, no note, no user. */
export const problemMessage = (n: ProblemNotice) => ({ title: '⚑ A loop has a problem', message: `${n.spot} · ${n.loop} (${n.mode}): ${problemLabel(n.reason)}` });

/** `?spot=<id>`: that catalogue spot's counts and the user's own marks (two queries), or 400. */
export async function readMarks(db: D1Database, userId: string, url: URL, spots: readonly MarkSpot[]): Promise<Answer> {
  const id = url.searchParams.get('spot');
  const spot = spots.find((s) => s.id === id);
  if (!spot) return { status: 400, body: { error: 'spot: a catalogue spot’s id' } };
  return { status: 200, body: await marksOf(db, userId, spot.id) };
}

/** Which limit was reached, in plain words. */
const limitReached = (limit: 'user' | 'day', limits: MarkLimits) =>
  limit === 'user' ? `you’ve marked ${limits.perUserPerDay} loops today: try again tomorrow` : 'today’s loop marks are all in: try again tomorrow';

/**
 * A mark set: checked strictly, its loop one of the live build's (`names`, the bundled config/tours-names.json; 400),
 * written under the day's limits in one statement (429, naming which), answered
 * with the spot's marks as `GET` gives them. A problem also gives the admin's notice, sent by the caller.
 */
export async function saveMark(
  deps: { now: number },
  db: D1Database,
  userId: string,
  body: unknown,
  spots: readonly (MarkSpot & { name: string })[],
  names: ToursNames | null,
  limits: MarkLimits = DEFAULT_MARK_LIMITS,
): Promise<Answer & { notice: ProblemNotice | null }> {
  const parsed = parseMark(body, spots, names, deps.now);
  if ('error' in parsed) return { status: 400, body: { error: parsed.error }, notice: null };
  const mark = parsed.ok;
  if (!(await setMark(db, userId, mark, deps.now, limits))) {
    // Which limit, for the answer: the user's own first. Should a mark have gone meanwhile, the day's.
    const limit = markLimit(await marksOn(db, userId, utcDay(deps.now)), limits) ?? 'day';
    return { status: 429, body: { error: limitReached(limit, limits), limit }, notice: null };
  }
  const spot = spots.find((s) => s.id === mark.spot)!;
  const notice = mark.kind === 'problem' && mark.reason ? { spot: spot.name, loop: mark.loop, mode: mark.mode, reason: mark.reason } : null;
  return { status: 200, body: await marksOf(db, userId, mark.spot), notice };
}

/**
 * The user's own mark undone (400 when the input isn't one), answered with the spot's marks. Any name: a mark on a
 * loop that's gone can still be removed.
 */
export async function unmark(db: D1Database, userId: string, body: unknown, spots: readonly MarkSpot[]): Promise<Answer> {
  const parsed = parseUndo(body, spots);
  if ('error' in parsed) return { status: 400, body: { error: parsed.error } };
  await undoMark(db, userId, parsed.ok);
  return { status: 200, body: await marksOf(db, userId, parsed.ok.spot) };
}

/** Every open problem, oldest first, each with its spot's name and whether its loop is gone. */
export async function listReports(db: D1Database, spots: readonly (MarkSpot & { name: string })[], names: ToursNames | null): Promise<ListedReport[]> {
  return (await openReports(db)).map((r) => ({ ...r, spotName: spots.find((s) => s.id === r.spot)?.name ?? r.spot, gone: loopGone(names, r) }));
}

/** The admin's Done: `{id}` (400), an open problem by that id (404), closed. */
export async function doneReport(db: D1Database, body: unknown, now: number): Promise<Answer> {
  const parsed = parseReportDone(body);
  if (!parsed) return { status: 400, body: { error: 'send {"id": string}' } };
  if (!(await closeReport(db, parsed.id, now))) return { status: 404, body: { error: 'no such open problem' } };
  return { status: 200, body: { done: parsed.id } };
}
