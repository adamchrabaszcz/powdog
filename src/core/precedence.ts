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
