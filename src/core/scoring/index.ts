// Scoring (#23): a spot on a day, per riding mode, 0–100 with reasons; the rules are on the issue.
// Each mode is its own file; the numbers are in config/scoring.json (ADR 0011).

import { scoreDog } from './dog.ts';
import { scoreLift } from './lift.ts';
import { type Tally, confidenceOf, depthConfidence, result, worse } from './parts.ts';
import { DEFAULT_SCORING, type ScoringSettings } from './settings.ts';
import { scoreSplitboard } from './splitboard.ts';
import type { Mode, Score, SpotDay } from './types.ts';

export { SPREAD_WINDOW_HOURS, bestWindow, blend, daytimeHours, daytimeWeather, localise, localTime, modelWeight, snowSpreadMm } from './day.ts';
export type { LocalHour } from './day.ts';
export { DEFAULT_SCORING, withOverrides } from './settings.ts';
export type { ScoringSettings } from './settings.ts';
export { MODES } from './types.ts';
export type { AvalancheLevel, Confidence, DaytimeWeather, DogWindow, Mode, Ranking, Score, SpotDay } from './types.ts';

const byMode: Record<Mode, (d: SpotDay, s: ScoringSettings) => Tally> = {
  lift: scoreLift,
  splitboard: scoreSplitboard,
  dog: scoreDog,
};

/** Confidence is the worse of the snowfall spread and the depth check (#40), which also says why. */
export function scoreDay(d: SpotDay, mode: Mode, s: ScoringSettings = DEFAULT_SCORING): Score {
  const depth = depthConfidence(d.snowpack.depthCm, d.modelDepthsCm, s);
  return {
    spotId: d.spot.id,
    date: d.date,
    mode,
    confidence: worse(confidenceOf(d.snowSpreadMm, s), depth.confidence),
    confidenceWhy: depth.reason,
    avalancheLevel: d.avalancheLevel,
    ...result(byMode[mode](d, s)),
  };
}

/** The ranking order: excluded spots last, then highest score first. The personal step re-ranks with it too. */
export const byRank = (a: Score, b: Score) => Number(a.excluded) - Number(b.excluded) || b.score - a.score;

/** The best spots for a mode, highest score first; excluded spots last, with their reasons. */
export function rank(days: SpotDay[], mode: Mode, s: ScoringSettings = DEFAULT_SCORING): Score[] {
  return days.map((d) => scoreDay(d, mode, s)).sort(byRank);
}
