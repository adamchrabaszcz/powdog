// The personal step (#61, ADR 0009, 0012): the shared scores are computed once for everyone, without
// personal data; each user's settings are applied afterwards, per request. Plain TypeScript, no I/O.

import type { Mode, Score } from './scoring/index.ts';
import { DEFAULT_SCORING, type ScoringSettings } from './scoring/settings.ts';

/** What the personal step needs to know about one user. */
export interface PersonalSettings {
  /** Estimated drive from the user's home base, hours, per spot id; empty when no home base is set. */
  driveHours: Record<string, number>;
}

/** Excluded spots last, then by score: the same order as the shared ranking. */
const byRank = (a: Score, b: Score) => Number(a.excluded) - Number(b.excluded) || b.score - a.score;

/**
 * The dog's drive limit (#43) on one shared score: a spot beyond `dog.maxDriveHours` is out for this
 * user, worded and placed as when dog scoring checked it: right after "dogs are not allowed here"
 * (the dog's only fact, checked first, so a fact-excluded day has it first) and before the other dog
 * rules. A newly excluded day keeps only its safety notes, like any excluded day. It's a judgement
 * call, so the day keeps the score it would have had without its rules and can still be a near miss (#54).
 */
function applyDrive(score: Score, hours: number | undefined, s: ScoringSettings): Score {
  if (score.mode !== 'dog' || hours === undefined || hours <= s.dog.maxDriveHours) return score;
  const reason = `about ${hours} h drive: too far for a dog day`;
  if (!score.excluded) {
    const reasons = [reason, ...score.reasons.slice(0, score.notes)];
    return { ...score, score: 0, excluded: true, scoreIfAllowed: score.score, failedRules: 1, reasons };
  }
  const at = score.scoreIfAllowed === null ? 1 : 0;
  const reasons = [...score.reasons.slice(0, at), reason, ...score.reasons.slice(at)];
  return { ...score, failedRules: score.failedRules + 1, reasons };
}

/** One user's view of the shared ranking: their drive limit applied, then ranked again. */
export function personalise(
  ranked: Record<Mode, Record<string, Score[]>>,
  user: PersonalSettings,
  s: ScoringSettings = DEFAULT_SCORING,
): Record<Mode, Record<string, Score[]>> {
  return Object.fromEntries(
    Object.entries(ranked).map(([mode, byDate]) => [
      mode,
      Object.fromEntries(
        Object.entries(byDate).map(([date, scores]) => [date, scores.map((x) => applyDrive(x, user.driveHours[x.spotId], s)).sort(byRank)]),
      ),
    ]),
  ) as Record<Mode, Record<string, Score[]>>;
}
