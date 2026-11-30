// The menu bar (#25): one user's picks as SwiftBar text: a title line, then the menu. Plain TypeScript,
// no I/O; the script in menubar/ fetches and prints.

import { MODES, type Mode, type Score } from '../core/scoring/index.ts';
import type { DayPicks, LatestView } from '../core/serve.ts';

const ICON: Record<Mode, string> = { lift: '🚡', splitboard: '🏂', dog: '🐕' };
const TITLE: Record<Mode, string> = { lift: 'Lift powder', splitboard: 'Splitboard', dog: 'Splitboard with the dog' };
const ZONE = 'Europe/Warsaw';
const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const WHEN = new Intl.DateTimeFormat('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: ZONE });

/** SwiftBar reads `|` as the start of a line's options. */
const clean = (s: string) => s.replace(/\|/g, '/');
const dayLabel = (date: string) => DAY.format(new Date(`${date}T12:00:00Z`));

/** The best pick of today or tomorrow across the modes, or null when there's none worth going for. */
function bestPick(v: LatestView): { mode: Mode; score: Score } | null {
  let best: { mode: Mode; score: Score } | null = null;
  for (const mode of MODES) {
    for (const day of v.modes[mode].slice(0, 2)) {
      const top = day.best ? day.picks.find((s) => s.spotId === day.best) : undefined;
      if (top && (!best || top.score > best.score.score)) best = { mode, score: top };
    }
  }
  return best;
}

function pickLines(day: DayPicks, names: Record<string, string>): string[] {
  const out: string[] = [];
  for (const s of day.picks) {
    out.push(`${clean(names[s.spotId] ?? s.spotId)}   ${s.score}  ·  ${s.confidence} | font=Menlo size=13`);
    for (const r of s.reasons) out.push(`--${clean(r)}`);
    if (s.confidenceWhy) out.push(`--${clean(s.confidenceWhy)} | color=gray`);
  }
  for (const s of day.nearMisses) {
    out.push(`– ${clean(names[s.spotId] ?? s.spotId)}   (${s.scoreIfAllowed})  out | color=gray font=Menlo size=13`);
    for (const r of s.reasons) out.push(`--${clean(r)}`);
  }
  if (!day.picks.length && !day.nearMisses.length) out.push('nothing worth going for | color=gray');
  return out;
}

/** The whole plugin output. `source` says where the picks come from, shown in the menu. */
export function renderMenu(v: LatestView, source: string, now: number): string {
  const best = bestPick(v);
  const name = (id: string) => clean(v.spotNames[id] ?? id);
  const title = v.outOfDate
    ? `powdog ⚠ ${Math.floor(v.ageHours)} h`
    : best
      ? `${ICON[best.mode]} ${name(best.score.spotId)} ${best.score.score}`
      : 'powdog –';
  const lines = [title, '---'];
  lines.push(`Run ${WHEN.format(new Date(v.runAt))} (Warsaw time), ${v.ageHours} h ago · ${source} | color=gray`);
  if (v.outOfDate) lines.push('Out of date: the last run is over 8 h old. No pick is the best. | color=red');
  if (!v.homeBase) lines.push('No home base: the dog’s drive limit is off | color=gray');
  for (const mode of MODES) {
    lines.push('---', `${ICON[mode]} ${TITLE[mode]} | size=14`);
    for (const day of v.modes[mode]) {
      lines.push(`${dayLabel(day.date)} | color=gray size=11`);
      lines.push(...pickLines(day, v.spotNames));
    }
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
export function renderProblem(reason: string, hint: string): string {
  return ['powdog ⚠', '---', clean(reason), `${clean(hint)} | color=gray`, '---', 'Refresh | refresh=true'].join('\n');
}
