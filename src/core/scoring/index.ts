// Scoring (#23): a spot on a day, per riding mode, 0–100 with reasons; the rules are on the issue.
// Each mode is its own file; the numbers are in config/scoring.json (ADR 0011).

import { scoreDog } from './dog.ts';
import { scoreLift } from './lift.ts';
import { runsConfidence } from '../short-range.ts';
import { type Tally, confidenceOf, depthConfidence, isLevelRule, result, sunConfidence, worse } from './parts.ts';
import { scorePiste } from './piste.ts';
import { DEFAULT_SCORING, type ScoringSettings } from './settings.ts';
import { scoreSplitboard } from './splitboard.ts';
import type { Mode, Score, SpotDay } from './types.ts';

export { SPREAD_WINDOW_HOURS, bestWindow, blend, daytimeHours, daytimePrecip, daytimeWeather, localise, localTime, modelWeight, snowSpreadMm, sunShare, withStandIns } from './day.ts';
export type { LocalHour } from './day.ts';
export { DEFAULT_SCORING, withOverrides } from './settings.ts';
export type { ScoringSettings } from './settings.ts';
export { MODES, POWDER_MODES } from './types.ts';
export { ABOVE_THE_CLOUDS, TOP_DEPTH_WORDS, depthState, isAboveClouds } from './parts.ts';
export type { DepthState } from './parts.ts';
export type { AvalancheLevel, Confidence, DaytimeWeather, DepthStation, DogWindow, Mode, Ranking, Score, SpotDay } from './types.ts';

/** Whether the day's depth started from a station's reading (#234): the top anchored. */
export const isStationDepth = (d: Pick<SpotDay, 'depth'>) => typeof d.depth.source === 'object' && d.depth.source !== null;

const byMode: Record<Mode, (d: SpotDay, s: ScoringSettings) => Tally> = {
  lift: scoreLift,
  splitboard: scoreSplitboard,
  dog: scoreDog,
  piste: scorePiste,
};

/**
 * Confidence is the worst of the snowfall spread, a second check, which also says why: the depth check
 * (#40), or for Piste the models' agreement on the sun (#140), as resorts make their own snow; and, for the
 * snow modes, how many short-range ensemble runs agree on the snow still to come (#102), which says why too.
 * The side's reason (#68) comes right after the failed rules and safety notes.
 */
export function scoreDay(d: SpotDay, mode: Mode, s: ScoringSettings = DEFAULT_SCORING): Score {
  const check =
    mode === 'piste'
      ? sunConfidence(d.dogWindow?.modelSunPct ?? [], s)
      : depthConfidence(d.snowpack.depthCm, d.modelDepthsCm, s, d.trustedDepthCm ?? null, d.trustedSpreadCm ?? 0, isStationDepth(d));
  // The short-range ensembles' runs (#102), for the snow modes: Piste's snow is the resort's own.
  const runs = mode === 'piste' ? runsConfidence(null, s) : runsConfidence(d.runsAgree, s);
  const scored = result(byMode[mode](d, s));
  const sideNote = d.side?.note;
  if (sideNote) scored.reasons.splice(scored.failedRules + scored.notes, 0, sideNote);
  const why = [check.reason, runs.reason].filter((r): r is string => r !== null);
  return {
    spotId: d.spot.id,
    date: d.date,
    mode,
    confidence: worse(worse(confidenceOf(d.snowSpreadMm, s), check.confidence), runs.confidence),
    confidenceWhy: why.length ? why.join('; ') : null,
    avalancheLevel: d.avalancheLevel,
    ...(d.side && { side: d.side.exposure }),
    ...scored,
  };
}

/**
 * Whether reason `i` is a safety note (the avalanche line), so an out-of-date run marks it not current
 * (ADR 0012). The notes come right after the failed rules, as scoring orders `reasons`; the one rule for
 * every surface that shows reasons (#165 review).
 */
export const isSafetyNote = (s: Pick<Score, 'failedRules' | 'notes'>, i: number) => i >= s.failedRules && i < s.failedRules + s.notes;

/**
 * Whether reason `i` is a score's avalanche line: the first safety note, as every mode notes it before anything
 * else. Where the page and the menu bar put the bulletin's link and band words (#222, #231 review).
 */
export const isAvalancheLine = (s: Pick<Score, 'failedRules' | 'notes'>, i: number) => isSafetyNote(s, i) && i === s.failedRules;

/**
 * Whether reason `i` comes from the bulletin's level (#186): the safety note, a rule the level broke
 * ("avalanche danger 4: too high for the dog") or a penalty it gave ("avalanche danger 4: stay on the pistes"),
 * so each is marked when the bulletin has ended. Not our own warnings (a loaded crust): they're current whatever the bulletin.
 */
export const isLevelReason = (s: Pick<Score, 'failedRules' | 'notes' | 'reasons'>, i: number) => isSafetyNote(s, i) || isLevelRule(s.reasons[i]!);

/** The ranking order: excluded spots last, then highest score first. The personal step re-ranks with it too. */
export const byRank = (a: Score, b: Score) => Number(a.excluded) - Number(b.excluded) || b.score - a.score;

/** Between two sides of one spot, or a spot's modes on one day (#230): the ranking order, then, both excluded, the closer miss. */
export const betterSide = (a: Score, b: Score) => byRank(a, b) || (b.scoreIfAllowed ?? -1) - (a.scoreIfAllowed ?? -1);

/** The best spots for a mode, highest score first; excluded spots last, with their reasons. Each spot once, on its best side (#68). */
export function rank(days: SpotDay[], mode: Mode, s: ScoringSettings = DEFAULT_SCORING): Score[] {
  const best = new Map<string, Score>();
  for (const score of days.map((d) => scoreDay(d, mode, s))) {
    const held = best.get(score.spotId);
    if (!held || betterSide(score, held) < 0) best.set(score.spotId, score);
  }
  return [...best.values()].sort(byRank);
}
