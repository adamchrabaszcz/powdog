// The personal step (#61, ADR 0009, 0012): the shared scores are computed once for everyone, without
// personal data; each user's settings are applied afterwards, per request. Plain TypeScript, no I/O.

import { type Ranking, type Score, byRank } from './scoring/index.ts';
import { DEFAULT_SCORING, type ScoringSettings } from './scoring/settings.ts';

/** What the personal step needs to know about one user. */
export interface PersonalSettings {
  /** Estimated drive from the user's home base, hours, per spot id; empty when no home base is set. */
  driveHours: Record<string, number>;
}

/**
 * A drive limit on one shared score: the spot is out for this user, worded and placed as when scoring
 * checked it: after the facts, which scoring always puts first ("dogs are not allowed here"), and before
 * the mode's other rules. A newly excluded day keeps only its safety notes, like any excluded day. It's
 * a judgement call, so the day keeps the score it would have had without its rules and can still be a
 * near miss (#54).
 */
function outFor(score: Score, reason: string): Score {
  if (!score.excluded) {
    const reasons = [reason, ...score.reasons.slice(0, score.notes)];
    return { ...score, score: 0, excluded: true, scoreIfAllowed: score.score, failedRules: 1, reasons };
  }
  const reasons = [...score.reasons.slice(0, score.facts), reason, ...score.reasons.slice(score.facts)];
  return { ...score, failedRules: score.failedRules + 1, reasons };
}

/** The dog's drive limit (#43): beyond `dog.maxDriveHours` the spot is out for this user. */
function applyDogDrive(score: Score, hours: number, s: ScoringSettings): Score {
  return hours <= s.dog.maxDriveHours ? score : outFor(score, `about ${hours} h drive: too far for a dog day`);
}

/**
 * A Piste day is a day trip (#136): free up to `piste.freeDriveHours`, `piste.drivePenaltyPerHour` points
 * off for each hour beyond, out beyond `piste.maxDriveHours`. Out, it keeps its score without the drive,
 * like the dog's limit. The penalty's reason goes right after the failed rules and safety notes, so it
 * isn't lost among the parts; on a day already out it explains the lower score it could have had. A day
 * out for a fact has no such score and stays as it is.
 */
function applyDayTrip(score: Score, hours: number, s: ScoringSettings): Score {
  const c = s.piste;
  if (hours <= c.freeDriveHours) return score;
  if (hours > c.maxDriveHours) return outFor(score, `about ${hours} h drive: too far for a day trip`);
  const allowed = score.excluded ? score.scoreIfAllowed : score.score;
  if (allowed === null) return score;
  const lowered = Math.max(0, allowed - Math.round(c.drivePenaltyPerHour * (hours - c.freeDriveHours)));
  const at = score.failedRules + score.notes;
  const reasons = [...score.reasons.slice(0, at), `about ${hours} h drive: a long day trip`, ...score.reasons.slice(at)];
  return score.excluded ? { ...score, scoreIfAllowed: lowered, reasons } : { ...score, score: lowered, reasons };
}

/** The user's drive on one shared score, in the modes it counts in. */
function applyDrive(score: Score, hours: number | undefined, s: ScoringSettings): Score {
  if (hours === undefined) return score;
  if (score.mode === 'dog') return applyDogDrive(score, hours, s);
  if (score.mode === 'piste') return applyDayTrip(score, hours, s);
  return score;
}

/** One user's view of the shared ranking: their drive applied (dog and Piste), then ranked again in the same order. */
export function personalise(ranked: Ranking, user: PersonalSettings, s: ScoringSettings = DEFAULT_SCORING): Ranking {
  return Object.fromEntries(
    Object.entries(ranked).map(([mode, byDate]) => [
      mode,
      Object.fromEntries(
        Object.entries(byDate).map(([date, scores]) => [date, scores.map((x) => applyDrive(x, user.driveHours[x.spotId], s)).sort(byRank)]),
      ),
    ]),
  ) as Ranking;
}
