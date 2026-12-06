// A powder day always wins (#106): Piste may lead (the menu-bar title and ◀, pick alerts, the snowfall
// heads-up) only where no powder pick is worth going. Precedence, not a score cap: Piste keeps its own
// score and section. Plain TypeScript, no I/O.

import { DEFAULT_SCORING, type Mode, POWDER_MODES, type Score, type ScoringSettings } from './scoring/index.ts';
import type { DayPicks, LatestView } from './serve.ts';

/** A day's best pick, if it has one. */
export const bestOf = (day: DayPicks | undefined): Score | undefined => (day?.best ? day.picks.find((p) => p.spotId === day.best) : undefined);

/** A pick that would send a pick alert (#83): at `alerts.minScore`, and not low confidence unless allowed. */
export const wouldAlert = (pick: Score, s: ScoringSettings = DEFAULT_SCORING) =>
  pick.score >= s.alerts.minScore && (pick.confidence !== 'low' || s.alerts.allowLowConfidence);

/**
 * The modes that may lead on `dates`: the powder modes always, Piste only when none of their best picks
 * on those dates is `worth` going. A view from a Worker without Piste has the powder modes only.
 */
export function leadingModes(view: Pick<LatestView, 'modes'>, dates: string[], worth: (pick: Score) => boolean): Mode[] {
  const powderDay = POWDER_MODES.some((m) =>
    dates.some((date) => {
      const pick = bestOf((view.modes[m] ?? []).find((d) => d.date === date));
      return pick !== undefined && worth(pick);
    }),
  );
  return powderDay || view.modes.piste === undefined ? [...POWDER_MODES] : [...POWDER_MODES, 'piste'];
}

/** The best pick across the modes: where and when. */
export interface Best {
  mode: Mode;
  date: string;
  score: Score;
}

/**
 * The best pick of the first two days across the modes, or null when there's none: what the menu-bar title
 * and the phone page's first screen show (#150). A powder day always wins: Piste only when neither day has
 * a powder pick worth going for (a score of `worthGoingFrom` or more), however high Piste scores. Worth
 * going is the score alone, like the menu bar's filled circle; the ❄ submenu's "After it:" uses the
 * alert's test (score and confidence) on purpose, as it is the heads-up's own text. Pass only the days
 * still to come.
 */
export function bestPick(days: Partial<Record<Mode, DayPicks[]>>, worthGoingFrom: number): Best | null {
  const dates = [...new Set(Object.values(days).flatMap((ds) => ds.slice(0, 2).map((d) => d.date)))];
  let best: Best | null = null;
  for (const mode of leadingModes({ modes: days as Record<Mode, DayPicks[]> }, dates, (s) => s.score >= worthGoingFrom)) {
    for (const day of (days[mode] ?? []).slice(0, 2)) {
      const top = bestOf(day);
      if (top && (!best || top.score > best.score.score)) best = { mode, date: day.date, score: top };
    }
  }
  return best;
}
