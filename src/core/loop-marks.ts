// Feedback on a tours loop (#365, ADR 0026): a signed-in user marks a loop ridden (✓) or reports a problem with it
// (⚑). This checks what the browser sends, strictly, decides the day's limits and shapes what the map and the admin
// read. Plain TypeScript, no I/O: the Worker reads and writes D1 and tells the admin.

import type { ToursNames } from './tours-names.ts';
import { MODES, type Mode } from './tours/types.ts';

/** The fixed reasons for a problem, in the order the map offers them: the id stored, the words shown. */
export const LOOP_PROBLEMS = [
  { id: 'no-way-through', label: 'no way through' },
  { id: 'not-ridden', label: 'not where people ride' },
  { id: 'ride-out', label: 'ride-out doesn’t work' },
  { id: 'way-up', label: 'way up wrong' },
  { id: 'closed', label: 'closed or protected' },
  { id: 'dangerous', label: 'dangerous' },
  { id: 'other', label: 'other' },
] as const;

export type LoopProblem = (typeof LOOP_PROBLEMS)[number]['id'];

/** The reason shown at once as a red ⚠ chip, no review needed. */
export const DANGEROUS: LoopProblem = 'dangerous';

export const MARK_KINDS = ['ridden', 'problem'] as const;
export type MarkKind = (typeof MARK_KINDS)[number];

/**
 * How big a mark may be, tuned here: a loop's name, a note, the descent's points and how far from the spot's point
 * (catalogue) each may lie; the browser simplifies the descent to `toleranceM`, as the names file does.
 */
export const LOOP_MARK_MAX = { loop: 200, note: 300, points: 400, withinKm: 15, toleranceM: 25 } as const;

/** A loop, as a mark names it: its spot, its mode and its name in the build the browser had. */
export interface LoopRef {
  spot: string;
  mode: Mode;
  loop: string;
}

/** A mark as checked: a ridden one may carry a month, a problem its reason and a note; both the descent. */
export interface LoopMark extends LoopRef {
  kind: MarkKind;
  reason: LoopProblem | null;
  note: string | null;
  /** YYYY-MM, never after `now`'s month (UTC). */
  month: string | null;
  /** The descent, [lon, lat] to 5 decimals. */
  line: [number, number][];
}

/** A catalogue spot's id and point: what a mark is checked against. */
export interface MarkSpot {
  id: string;
  lat: number;
  lon: number;
}

type Parsed<T> = { ok: T } | { error: string };

const length = (s: string) => [...s].length;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const CONTROL = /[\u0000-\u001f\u007f]/;
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

/** Kilometres between two points on a flat projection at the first one: fine over 15 km. */
function km(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dx = (b.lon - a.lon) * 111.32 * Math.cos((a.lat * Math.PI) / 180);
  const dy = (b.lat - a.lat) * 110.574;
  return Math.hypot(dx, dy);
}

/** The loop a mark names: a catalogue spot, one of the modes, a name on one line of 1 to `LOOP_MARK_MAX.loop` characters. */
function refOf(b: Record<string, unknown>, spots: readonly MarkSpot[]): Parsed<{ ref: LoopRef; spot: MarkSpot }> {
  const spot = typeof b.spot === 'string' ? spots.find((s) => s.id === b.spot) : undefined;
  if (!spot) return { error: 'spot: a catalogue spot’s id' };
  if (!MODES.includes(b.mode as Mode)) return { error: `mode: one of ${MODES.join(', ')}` };
  if (typeof b.loop !== 'string' || !b.loop || length(b.loop) > LOOP_MARK_MAX.loop || CONTROL.test(b.loop)) return { error: `loop: the loop’s name, 1 to ${LOOP_MARK_MAX.loop} characters on one line` };
  return { ok: { ref: { spot: spot.id, mode: b.mode as Mode, loop: b.loop }, spot } };
}

/** The descent: 2 to `LOOP_MARK_MAX.points` points [lon, lat], each to 5 decimals and within `withinKm` of the spot's point. */
function lineOf(raw: unknown, spot: MarkSpot): Parsed<[number, number][]> {
  const error = { error: `line: 2 to ${LOOP_MARK_MAX.points} points [lon, lat] to 5 decimals, within ${LOOP_MARK_MAX.withinKm} km of the spot` };
  if (!Array.isArray(raw) || raw.length < 2 || raw.length > LOOP_MARK_MAX.points) return error;
  const out: [number, number][] = [];
  for (const p of raw) {
    if (!Array.isArray(p) || p.length !== 2) return error;
    const [lon, lat] = p as unknown[];
    if (typeof lon !== 'number' || typeof lat !== 'number' || !Number.isFinite(lon) || !Number.isFinite(lat)) return error;
    if (round5(lon) !== lon || round5(lat) !== lat || km(spot, { lat, lon }) > LOOP_MARK_MAX.withinKm) return error;
    out.push([lon, lat]);
  }
  return { ok: out };
}

/** A ridden month: absent, or YYYY-MM no later than `now`'s month (UTC). */
function monthOf(raw: unknown, now: number): Parsed<string | null> {
  if (raw === undefined || raw === null) return { ok: null };
  if (typeof raw !== 'string' || !MONTH.test(raw) || raw > new Date(now).toISOString().slice(0, 7)) return { error: 'month: YYYY-MM, not in the future' };
  return { ok: raw };
}

/** A problem's note: absent, or up to `LOOP_MARK_MAX.note` characters as typed (lines kept, ends trimmed); empty is none. */
function noteOf(raw: unknown): Parsed<string | null> {
  if (raw === undefined || raw === null) return { ok: null };
  if (typeof raw !== 'string') return { error: `note: up to ${LOOP_MARK_MAX.note} characters` };
  const note = raw.replace(/\r\n?/g, '\n').trim();
  if (length(note) > LOOP_MARK_MAX.note) return { error: `note: up to ${LOOP_MARK_MAX.note} characters` };
  return { ok: note || null };
}

const RIDDEN_FIELDS = new Set(['spot', 'mode', 'loop', 'kind', 'month', 'line']);
const PROBLEM_FIELDS = new Set(['spot', 'mode', 'loop', 'kind', 'reason', 'note', 'line']);

/**
 * A mark to set, checked strictly: `{spot, mode, loop, kind: "ridden", month?, line}` or `{spot, mode, loop, kind:
 * "problem", reason, note?, line}`. An unknown field, a wrong type or a value out of bounds is refused, and so is a
 * loop the live build hasn't got (`names`, by spot, mode and name; without names, none is known); the error names the
 * field, never the value, which came from the request.
 */
export function parseMark(body: unknown, spots: readonly MarkSpot[], names: ToursNames | null, now: number): Parsed<LoopMark> {
  if (!isObject(body)) return { error: 'send {"spot", "mode", "loop", "kind", "line"}, with "month" for ridden, "reason" and "note" for a problem' };
  if (!MARK_KINDS.includes(body.kind as MarkKind)) return { error: `kind: one of ${MARK_KINDS.join(', ')}` };
  const kind = body.kind as MarkKind;
  const fields = kind === 'ridden' ? RIDDEN_FIELDS : PROBLEM_FIELDS;
  if (Object.keys(body).some((k) => !fields.has(k))) return { error: `unknown field: send only ${[...fields].join(', ')}` };
  const ref = refOf(body, spots);
  if ('error' in ref) return ref;
  if (loopGone(names, ref.ok.ref) !== false) return { error: 'loop: no such loop in the spot’s live build' };
  let reason: LoopProblem | null = null;
  let note: string | null = null;
  let month: string | null = null;
  if (kind === 'problem') {
    if (!LOOP_PROBLEMS.some((p) => p.id === body.reason)) return { error: `reason: one of ${LOOP_PROBLEMS.map((p) => p.id).join(', ')}` };
    reason = body.reason as LoopProblem;
    const n = noteOf(body.note);
    if ('error' in n) return n;
    note = n.ok;
  } else {
    const m = monthOf(body.month, now);
    if ('error' in m) return m;
    month = m.ok;
  }
  const line = lineOf(body.line, ref.ok.spot);
  if ('error' in line) return line;
  return { ok: { ...ref.ok.ref, kind, reason, note, month, line: line.ok } };
}

const UNDO_FIELDS = new Set(['spot', 'mode', 'loop', 'kind']);

/** A mark to undo, checked strictly: `{spot, mode, loop, kind}`. */
export function parseUndo(body: unknown, spots: readonly MarkSpot[]): Parsed<LoopRef & { kind: MarkKind }> {
  if (!isObject(body)) return { error: 'send {"spot", "mode", "loop", "kind"}' };
  if (Object.keys(body).some((k) => !UNDO_FIELDS.has(k))) return { error: 'unknown field: send only spot, mode, loop, kind' };
  if (!MARK_KINDS.includes(body.kind as MarkKind)) return { error: `kind: one of ${MARK_KINDS.join(', ')}` };
  const ref = refOf(body, spots);
  if ('error' in ref) return ref;
  return { ok: { ...ref.ok.ref, kind: body.kind as MarkKind } };
}

/** The admin's Done on a problem: `{id}`, a string; null otherwise. */
export function parseReportDone(body: unknown): { id: string } | null {
  if (!isObject(body) || Object.keys(body).length !== 1 || typeof body.id !== 'string' || !body.id || body.id.length > 64) return null;
  return { id: body.id };
}

/** How many marks a day the Worker takes, ridden and problems together: per user and for everyone, each per UTC day. Tuned here. */
export interface MarkLimits {
  perUserPerDay: number;
  perDay: number;
}

export const DEFAULT_MARK_LIMITS: MarkLimits = { perUserPerDay: 30, perDay: 300 };

/** Which limit a new mark would pass, or null when it may go: the user's own first, then everyone's. */
export function markLimit(today: { mine: number; all: number }, limits: MarkLimits = DEFAULT_MARK_LIMITS): 'user' | 'day' | null {
  if (today.mine >= limits.perUserPerDay) return 'user';
  if (today.all >= limits.perDay) return 'day';
  return null;
}

/** One loop's counts as others see them: how many rode it, and the open problems by reason. */
export interface LoopCounts {
  ridden: number;
  problems: Partial<Record<LoopProblem, number>>;
}

/** The user's own mark on a loop, for the map's filled buttons: never another's. */
export interface OwnMark {
  mode: Mode;
  loop: string;
  kind: MarkKind;
  reason: LoopProblem | null;
  month: string | null;
}

/** What the map reads for a spot: the counts per mode and loop name, and the user's own marks. */
export interface SpotMarks {
  counts: Record<string, Record<string, LoopCounts>>;
  mine: OwnMark[];
}

/** A counted row as D1 gives it: closed problems already left out. */
export interface CountRow {
  mode: string;
  loop: string;
  kind: string;
  reason: string | null;
  n: number;
}

/** The rows of a spot's counts shaped for the map, nested by mode then name (prototype-free, so any name is a plain key). */
export function shapeCounts(rows: readonly CountRow[]): SpotMarks['counts'] {
  const counts: SpotMarks['counts'] = Object.create(null);
  for (const r of rows) {
    const byMode = (counts[r.mode] ??= Object.create(null) as Record<string, LoopCounts>);
    const c = (byMode[r.loop] ??= { ridden: 0, problems: {} });
    if (r.kind === 'ridden') c.ridden += r.n;
    else if (r.reason && LOOP_PROBLEMS.some((p) => p.id === r.reason)) c.problems[r.reason as LoopProblem] = (c.problems[r.reason as LoopProblem] ?? 0) + r.n;
  }
  return counts;
}

/** An open problem as the admin's list shows it: where, why, the note, when; never who sent it. */
export interface ListedReport extends LoopRef {
  id: string;
  spotName: string;
  reason: string;
  note: string | null;
  /** ISO UTC. */
  createdAt: string;
  /** No loop of that mode and name in the live build; null without a names file to tell. */
  gone: boolean | null;
}

/** The words of a reason, for the admin's list and message. */
export const problemLabel = (id: string) => LOOP_PROBLEMS.find((p) => p.id === id)?.label ?? id;

/**
 * Whether a mark's loop is gone from the live build: no loop of that mode and name in the spot's entry of the names
 * file (config/tours-names.json, written with the manifest). Null when there's no names file to tell.
 */
export function loopGone(names: ToursNames | null, ref: LoopRef): boolean | null {
  if (!names) return null;
  const loops = Object.hasOwn(names.spots, ref.spot) ? names.spots[ref.spot]! : [];
  return !loops.some((l) => l.mode === ref.mode && l.name === ref.loop);
}
