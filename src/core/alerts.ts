// Pick alerts (#83): after a run, tell a user about a really good pick coming up, once per mode, day and
// spot. Plain TypeScript, no I/O: the Worker remembers what was sent and sends the messages.

import { MODE_ICON, MODE_TITLE, dayLabel, localDate, timeLabel } from './labels.ts';
import { DEFAULT_SCORING, MODES, type Score, type ScoringSettings } from './scoring/index.ts';
import type { LatestView } from './serve.ts';

export interface PickAlert {
  /** `mode:date:spot`: alerted once. */
  key: string;
  /** The day it's for, to forget the key once the day has passed. */
  date: string;
  /** Under 40 characters, so it reads on a watch (ADR 0007). */
  title: string;
  message: string;
}

const TITLE_MAX = 40;
/** The first reasons in the message: the avalanche note always first, as everywhere. */
const REASONS = 3;

function title(icon: string, date: string, name: string, score: number): string {
  const fixed = `${icon} ${dayLabel(date)}:  ${score}`;
  const room = TITLE_MAX - [...fixed].length;
  const short = [...name].length > room ? `${[...name].slice(0, room - 1).join('')}…` : name;
  return `${icon} ${dayLabel(date)}: ${short} ${score}`;
}

/**
 * New alerts from one user's view of a run: per mode, the best pick of each of the first days at the bar,
 * not yet sent; the highest first, at most `maxPerRun`. Nothing from a run that's out of date, so an old
 * run never looks like news.
 */
export function pickAlerts(view: LatestView, sent: ReadonlySet<string>, now: number, s: ScoringSettings = DEFAULT_SCORING): PickAlert[] {
  if (view.outOfDate) return [];
  const a = s.alerts;
  const from = localDate(now, s.daytime.timeZone);
  const found: { alert: PickAlert; score: number }[] = [];
  for (const mode of MODES) {
    for (const day of view.modes[mode].filter((d) => d.date >= from).slice(0, a.days)) {
      const pick: Score | undefined = day.picks.find((p) => p.spotId === day.best);
      if (!pick || pick.score < a.minScore || (pick.confidence === 'low' && !a.allowLowConfidence)) continue;
      const key = `${mode}:${day.date}:${pick.spotId}`;
      if (sent.has(key)) continue;
      const name = view.spotNames[pick.spotId] ?? pick.spotId;
      const message = [
        `${MODE_TITLE[mode]}, ${dayLabel(day.date)}: ${name}, score ${pick.score}, ${pick.confidence} confidence.`,
        ...pick.reasons.slice(0, REASONS),
        ...(pick.confidenceWhy ? [pick.confidenceWhy] : []),
        `Run of ${timeLabel(Date.parse(view.runAt), s.daytime.timeZone)} (${s.daytime.timeZone.split('/').pop()!.replace(/_/g, ' ')} time).`,
      ].join('\n');
      found.push({ alert: { key, date: day.date, title: title(MODE_ICON[mode], day.date, name, pick.score), message }, score: pick.score });
    }
  }
  return found
    .sort((x, y) => y.score - x.score)
    .slice(0, a.maxPerRun)
    .map((f) => f.alert);
}
