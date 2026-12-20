// How modes and days are named wherever a person reads them: the menu bar (#25), notifications (#83) and the phone page (#268).
// Plain TypeScript, no I/O.

import type { Mode } from './scoring/index.ts';

export const MODE_ICON: Record<Mode, string> = { lift: '🚡', splitboard: '🏂', dog: '🐕', piste: '⛷' };
/**
 * A mode's one name (#268), shown everywhere a mode is named: the phone page's tabs, titles, tiles and rows, the
 * spot page, the menu bar, notifications and the picks report. Next to the mode's icon wherever there's one.
 */
export const MODE_NAME: Record<Mode, string> = { lift: 'Lift', splitboard: 'Split', dog: 'Dog', piste: 'Piste' };
/** What a mode means, for screen readers only (an `aria-label`, `.sr` text): the short name says it to the eye. */
export const MODE_SPOKEN: Record<Mode, string> = { lift: 'Lift powder', splitboard: 'Splitboard', dog: 'Splitboard with the dog', piste: 'Piste' };

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
/** "Sat 5 Dec" for a local date (YYYY-MM-DD). */
export const dayLabel = (date: string) => DAY.format(new Date(`${date}T12:00:00Z`));

/** The local date after `date` (YYYY-MM-DD). */
export const dayAfter = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Two days: "Sat 12–Sun 13 Dec"; the first month only when it differs ("Thu 31 Dec–Fri 1 Jan"). */
export function daysLabel(from: string, until: string): string {
  const [a, b] = [dayLabel(from), dayLabel(until)];
  return `${a.slice(-3) === b.slice(-3) ? a.slice(0, -4) : a}–${b}`;
}

/** Today's date (YYYY-MM-DD) in a time zone: a run's first day is yesterday after midnight until the next run. */
export const localDate = (now: number, timeZone: string) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date(now));

/** A notification title's limit, so it reads on a watch (ADR 0007). */
export const TITLE_MAX = 40;

/** `before + name + after` within `TITLE_MAX` characters: only the name is cut, with "…". */
export function fitTitle(before: string, name: string, after: string): string {
  const room = TITLE_MAX - [...`${before}${after}`].length;
  const short = [...name].length > room ? `${[...name].slice(0, Math.max(room - 1, 0)).join('')}…` : name;
  return `${before}${short}${after}`;
}

/** "Mon 11:17" in a time zone. */
export const timeLabel = (at: number, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(at));
