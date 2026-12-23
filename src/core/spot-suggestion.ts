// Suggesting a spot from the app (#274, ADR 0023): the suggestion a signed-in user sends, checked strictly, and
// how many a day the Worker files. Plain TypeScript, no I/O: the Worker reads D1 and calls GitHub, this only
// decides.

import { POINT_RANGE, type Point, pointFrom } from './spot-point.ts';
import { COUNTRIES, type Country } from './spots.ts';

/** The longest a spot's name, a note, a credit name and a map link may be. Tuned here. */
export const SUGGESTION_MAX = { name: 80, note: 500, credit: 30, point: 2000 } as const;

/** A suggestion as checked: plain values, the point from lat/lon or a map link, null without one. */
export interface Suggestion {
  name: string;
  country: Country;
  point: Point | null;
  note: string;
  /** The name to credit on the public request, or null: never stored (ADR 0023). */
  credit: string | null;
}

const FIELDS = new Set(['name', 'country', 'lat', 'lon', 'point', 'note', 'credit']);

/** Letters of any script (with their marks), digits, spaces and `-_.`: nothing markdown or a mention could use. */
const CREDIT_NAME = /^[\p{L}\p{M}0-9 ._-]+$/u;

/** Characters, not UTF-16 units, so a name in any script gets the same room. */
const length = (s: string) => [...s].length;

/** One line: every run of white space, a new line too, one space; trimmed. */
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

export const isCountry = (c: unknown): c is Country => typeof c === 'string' && (COUNTRIES as readonly string[]).includes(c);

/** A spot's name as typed, on one line, 1 to `SUGGESTION_MAX.name` characters; null otherwise. */
export function spotName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = oneLine(raw);
  return name && length(name) <= SUGGESTION_MAX.name ? name : null;
}

const inRange = (x: unknown, r: { min: number; max: number }): x is number => typeof x === 'number' && Number.isFinite(x) && x >= r.min && x <= r.max;

/** The point: lat and lon both (numbers inside `POINT_RANGE`), or a map link or "lat, lon" text, or none; never two. */
function pointOf(b: Record<string, unknown>): { ok: Point | null } | { error: string } {
  const hasLatLon = b.lat !== undefined || b.lon !== undefined;
  if (b.point !== undefined) {
    if (hasLatLon) return { error: 'point: send a map link or lat and lon, not both' };
    if (typeof b.point !== 'string' || length(b.point) > SUGGESTION_MAX.point) return { error: 'point: send a map link or "lat, lon"' };
    const p = pointFrom(b.point);
    return p ? { ok: p } : { error: 'point: not a point we can read (a full map link or "lat, lon")' };
  }
  if (!hasLatLon) return { ok: null };
  if (!inRange(b.lat, POINT_RANGE.lat) || !inRange(b.lon, POINT_RANGE.lon)) return { error: 'lat, lon: send both, as numbers inside the catalogue’s area' };
  return { ok: { lat: b.lat, lon: b.lon } };
}

/** The credit: absent, or `{name}`, its name trimmed, 1 to `SUGGESTION_MAX.credit` characters of `CREDIT_NAME`. */
function creditOf(raw: unknown): { ok: string | null } | { error: string } {
  if (raw === undefined) return { ok: null };
  const error = { error: `credit: send {"name": up to ${SUGGESTION_MAX.credit} letters, digits, spaces, - _ .}` };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return error;
  const keys = Object.keys(raw);
  const { name } = raw as Record<string, unknown>;
  if (keys.length !== 1 || typeof name !== 'string') return error;
  const trimmed = name.trim();
  return trimmed && length(trimmed) <= SUGGESTION_MAX.credit && CREDIT_NAME.test(trimmed) ? { ok: trimmed } : error;
}

/**
 * `{name, country, lat?, lon?, point?, note, credit?: {name}}` checked strictly: an unknown field, a wrong type or a
 * value out of bounds is refused. The error names the field, never the value, which came from the request.
 */
export function parseSuggestion(body: unknown): { ok: Suggestion } | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'send {"name", "country", "note"}, with "lat" and "lon" or "point" and "credit" if you like' };
  const b = body as Record<string, unknown>;
  if (Object.keys(b).some((k) => !FIELDS.has(k))) return { error: 'unknown field: send only name, country, lat, lon, point, note and credit' };
  const name = spotName(b.name);
  if (!name) return { error: `name: 1 to ${SUGGESTION_MAX.name} characters` };
  if (!isCountry(b.country)) return { error: `country: one of ${COUNTRIES.join(', ')}` };
  const point = pointOf(b);
  if ('error' in point) return point;
  if (typeof b.note !== 'string' || length(b.note.trim()) > SUGGESTION_MAX.note) return { error: `note: up to ${SUGGESTION_MAX.note} characters` };
  const credit = creditOf(b.credit);
  if ('error' in credit) return credit;
  return { ok: { name, country: b.country, point: point.ok, note: b.note.replace(/\r\n?/g, '\n').trim(), credit: credit.ok } };
}

/** How many suggestions the Worker files: per user and for everyone, each per UTC day. Tuned here. */
export interface SuggestLimits {
  perUserPerDay: number;
  perDay: number;
}

export const DEFAULT_SUGGEST_LIMITS: SuggestLimits = { perUserPerDay: 3, perDay: 10 };

/** The start of `now`'s UTC day, ISO, as `created_at` is stored: the limits count from it. */
export const utcDayStart = (now: number) => `${new Date(now).toISOString().slice(0, 10)}T00:00:00.000Z`;

/** Which limit a new suggestion would pass, or null when it may go: the user's own first, then everyone's. */
export function suggestionLimit(today: { mine: number; all: number }, limits: SuggestLimits = DEFAULT_SUGGEST_LIMITS): 'user' | 'day' | null {
  if (today.mine >= limits.perUserPerDay) return 'user';
  if (today.all >= limits.perDay) return 'day';
  return null;
}
