// The menu bar (#25, #94): one user's picks as SwiftBar text: a title line, then the menu. Plain TypeScript,
// no I/O; the script in menubar/ fetches, picks the icon and prints.
//
// The menu is short on purpose: per mode one line per day with that day's best pick; everything else
// (reasons, the other picks, near misses) sits in that line's submenu. SwiftBar nests with "--" per level.

import { MODE_ICON as ICON, MODE_TITLE as TITLE, dayLabel, localDate, timeLabel } from '../core/labels.ts';
import { type Confidence, DEFAULT_SCORING, MODES, type Mode, type Score } from '../core/scoring/index.ts';
import type { DayPicks, LatestView } from '../core/serve.ts';

const ZONE = DEFAULT_SCORING.daytime.timeZone;
const WHEN = { format: (d: Date) => timeLabel(d.getTime(), ZONE) };

/** Confidence at a glance; the word and why are in the pick's submenu (every number says how sure it is). */
export const CONFIDENCE_DOT: Record<Confidence, string> = { high: '🟢', medium: '🟡', low: '🔴' };
/** The best pick's line: a star and a colour that reads on a light and a dark menu (SwiftBar "light,dark"). */
const BEST = { mark: '★', color: '#1f7a3a,#5fd37f' };

/** SwiftBar reads `|` as the start of a line's options. */
const clean = (s: string) => s.replace(/\|/g, '/');
const sub = (depth: number) => '--'.repeat(depth);
const today = (now: number) => localDate(now, ZONE);
/** "Sat" from "Sat 5 Dec". */
const weekday = (date: string) => dayLabel(date).split(' ')[0]!;

interface Best {
  mode: Mode;
  date: string;
  score: Score;
}

/** The best pick of today or tomorrow across the modes, or null when there's none worth going for. */
function bestPick(days: Record<Mode, DayPicks[]>): Best | null {
  let best: Best | null = null;
  for (const mode of MODES) {
    for (const day of days[mode].slice(0, 2)) {
      const top = day.best ? day.picks.find((s) => s.spotId === day.best) : undefined;
      if (top && (!best || top.score > best.score.score)) best = { mode, date: day.date, score: top };
    }
  }
  return best;
}

/**
 * A score's reasons at `depth`, the avalanche line first as scoring put it; when the run is out of date,
 * the safety notes say so and when they're from (ADR 0012: kept, marked not current). Then the
 * confidence in words, and why when it isn't high.
 */
function reasonLines(s: Score, stale: string | null, depth: number): string[] {
  const notesFrom = s.excluded ? s.failedRules : 0;
  const reasons = s.reasons.map((r, i) =>
    stale && i >= notesFrom && i < notesFrom + s.notes ? `${sub(depth)}${clean(r)} (not current, ${stale}) | color=gray` : `${sub(depth)}${clean(r)}`,
  );
  const why = s.confidenceWhy ? `: ${clean(s.confidenceWhy)}` : '';
  return [...reasons, `${sub(depth)}confidence ${s.confidence}${why} | color=gray`];
}

/** One pick as a line: name padded so the scores line up (Menlo), score and dot. */
const pickText = (name: string, width: number, s: Score) => `${name.padEnd(width)}  ${String(s.score).padStart(3)} ${CONFIDENCE_DOT[s.confidence]}`;

/** A mode's day: one line with its best pick (or "nothing"), the rest in its submenu. */
function dayLines(day: DayPicks, mode: Mode, best: Best | null, names: (id: string) => string, width: number, stale: string | null): string[] {
  const label = `${dayLabel(day.date).padEnd(10)}  `;
  const lead = day.picks.find((s) => s.spotId === day.best) ?? day.picks[0];
  const out: string[] = [];
  if (lead) {
    const isBest = best !== null && best.mode === mode && best.date === day.date && best.score.spotId === lead.spotId;
    const mark = isBest ? `${BEST.mark} ` : '  ';
    const options = isBest ? `font=Menlo size=13 color=${BEST.color}` : 'font=Menlo size=13';
    out.push(`${mark}${label}${pickText(names(lead.spotId), width, lead)} | ${options}`);
    out.push(...reasonLines(lead, stale, 1));
  } else {
    out.push(`  ${label}nothing worth going for | font=Menlo size=13 color=gray`);
  }
  const others = day.picks.filter((s) => s !== lead);
  if (lead && (others.length || day.nearMisses.length)) out.push('-----');
  for (const s of others) {
    out.push(`--${pickText(names(s.spotId), width, s)} | font=Menlo size=13`);
    out.push(...reasonLines(s, stale, 2));
  }
  for (const s of day.nearMisses) {
    out.push(`--– ${names(s.spotId)} (${s.scoreIfAllowed}) out | color=gray font=Menlo size=13`);
    out.push(...reasonLines(s, stale, 2));
  }
  return out;
}

/** What goes after the title's `|`: the icon, when the plugin has one. */
const titleOptions = (icon: string | null) => (icon ? ` | image=${icon}` : '');

/**
 * The whole plugin output. `source` says where the picks come from, shown in the menu; `icon` is the
 * menu bar icon as base64 PNG, or null to show text only.
 */
export function renderMenu(v: LatestView, source: string, now: number, icon: string | null = null): string {
  // Days before today (Warsaw) are gone: never a pick for yesterday.
  const from = today(now);
  const days = Object.fromEntries(MODES.map((m) => [m, v.modes[m].filter((d) => d.date >= from)])) as Record<Mode, DayPicks[]>;
  // An out-of-date run has no best pick (ADR 0012), whatever the view says.
  const best = v.outOfDate ? null : bestPick(days);
  const stale = v.outOfDate ? `run of ${WHEN.format(new Date(v.runAt))}` : null;
  const names = (id: string) => clean(v.spotNames[id] ?? id);
  const width = Math.max(0, ...MODES.flatMap((m) => days[m].flatMap((d) => d.picks.map((s) => [...names(s.spotId)].length))));
  const title = v.outOfDate
    ? `powdog ⚠ ${Math.floor(v.ageHours)} h`
    : best
      ? `${ICON[best.mode]} ${weekday(best.date)} · ${names(best.score.spotId)} ${best.score.score} ${CONFIDENCE_DOT[best.score.confidence]}`
      : 'powdog –';
  const lines = [`${title}${titleOptions(icon)}`, '---'];
  lines.push(`Run ${WHEN.format(new Date(v.runAt))} (Warsaw time), ${v.ageHours} h ago · ${source} | color=gray`);
  if (v.outOfDate) lines.push('Out of date: the last run is over 8 h old. No pick is the best. | color=red');
  if (!v.homeBase) lines.push('No home base: the dog’s drive limit is off | color=gray');
  for (const mode of MODES) {
    lines.push('---', `${ICON[mode]} ${TITLE[mode]} | size=14`);
    if (!days[mode].length) lines.push('  nothing worth going for | color=gray');
    for (const day of days[mode]) lines.push(...dayLines(day, mode, best, names, width, stale));
  }
  lines.push('---');
  if (v.problems.length) {
    lines.push(`Data problems (${v.problems.length}) | color=gray`);
    for (const p of v.problems.slice(0, 40)) lines.push(`--${clean(p)}`);
  }
  lines.push(`Refreshed ${WHEN.format(new Date(now))} | color=gray size=11`, 'Refresh | refresh=true');
  return lines.join('\n');
}

/** What the menu bar shows when it can't get picks: a short title, the reason in the menu. */
export function renderProblem(reason: string, hint: string, icon: string | null = null): string {
  return [`powdog ⚠${titleOptions(icon)}`, '---', clean(reason), `${clean(hint)} | color=gray`, '---', 'Refresh | refresh=true'].join('\n');
}
