// Pick alerts (#83): after a run, tell a user about a really good pick coming up, once per mode, day and
// spot. Plain TypeScript, no I/O: the Worker remembers what was sent and sends the messages.

import { expiredWords } from './avalanche.ts';
import { MODE_ICON, MODE_TITLE, dayLabel, fitTitle, localDate, timeLabel } from './labels.ts';
import { bestOf, leadingModes, wouldAlert } from './precedence.ts';
import { DEFAULT_SCORING, MODES, type Score, type ScoringSettings, isSafetyNote } from './scoring/index.ts';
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

/** The first reasons in the message: the avalanche note always first, as everywhere. */
const REASONS = 3;

const title = (icon: string, date: string, name: string, score: number) => fitTitle(`${icon} ${dayLabel(date)}: `, name, ` ${score}`);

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
  const worth = (p: Score) => wouldAlert(p, s);
  for (const mode of MODES) {
    for (const day of (view.modes[mode] ?? []).filter((d) => d.date >= from).slice(0, a.days)) {
      // A powder day always wins (#106): Piste alerts only on a day without a powder alert.
      if (!leadingModes(view, [day.date], worth).includes(mode)) continue;
      const pick = bestOf(day);
      if (!pick || !worth(pick)) continue;
      const key = `${mode}:${day.date}:${pick.spotId}`;
      if (sent.has(key)) continue;
      const name = view.spotNames[pick.spotId] ?? pick.spotId;
      // A level from a bulletin that has already ended says so (#186), never as today's.
      const expired = expiredWords(view.avalanche, pick, now);
      const message = [
        `${MODE_TITLE[mode]}, ${dayLabel(day.date)}: ${name}, score ${pick.score}, ${pick.confidence} confidence.`,
        ...pick.reasons.slice(0, REASONS).map((r, i) => (expired && isSafetyNote(pick, i) ? `${r} (${expired})` : r)),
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
