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

/** How a mode counts the drive: free up to `freeHours`, `perHour` points off for each hour beyond, out beyond `out.hours` if set. */
interface DrivePenalty {
  freeHours: number;
  perHour: number;
  /** The penalty's reason, after "about <h> h drive: ". */
  long: string;
  /** Beyond `hours` the spot is out for this user, saying `tooFar`; without it, never out, however far. */
  out?: { hours: number; tooFar: string };
}

/**
 * A long drive costs points (Piste #136, splitboard #203): free up to `freeHours`, `perHour` points off
 * for each hour beyond, out beyond `out.hours` when there is a limit. Out, it keeps its score without the
 * drive, like the dog's limit. The penalty's reason goes right after the failed rules and safety notes,
 * so it isn't lost among the parts; on a day already out it explains the lower score it could have had.
 * A day out for a fact has no such score and stays as it is.
 */
function applyDrivePenalty(score: Score, hours: number, p: DrivePenalty): Score {
  if (hours <= p.freeHours) return score;
  if (p.out && hours > p.out.hours) return outFor(score, `about ${hours} h drive: ${p.out.tooFar}`);
  const allowed = score.excluded ? score.scoreIfAllowed : score.score;
  if (allowed === null) return score;
  const lowered = Math.max(0, allowed - Math.round(p.perHour * (hours - p.freeHours)));
  const at = score.failedRules + score.notes;
  const reasons = [...score.reasons.slice(0, at), `about ${hours} h drive: ${p.long}`, ...score.reasons.slice(at)];
  return score.excluded ? { ...score, scoreIfAllowed: lowered, reasons } : { ...score, score: lowered, reasons };
}

/** A Piste day is a day trip (#136): `piste.freeDriveHours` free, `piste.drivePenaltyPerHour` beyond, out beyond `piste.maxDriveHours`. */
function applyDayTrip(score: Score, hours: number, s: ScoringSettings): Score {
  const c = s.piste;
  return applyDrivePenalty(score, hours, {
    freeHours: c.freeDriveHours,
    perHour: c.drivePenaltyPerHour,
    long: 'a long day trip',
    out: { hours: c.maxDriveHours, tooFar: 'too far for a day trip' },
  });
}

/** A splitboard tour far away comes after a closer one (#203): `splitboard.freeDriveHours` free, `splitboard.drivePenaltyPerHour` beyond, never out. */
function applyTourDrive(score: Score, hours: number, s: ScoringSettings): Score {
  const c = s.splitboard;
  return applyDrivePenalty(score, hours, { freeHours: c.freeDriveHours, perHour: c.drivePenaltyPerHour, long: 'a long way for a tour' });
}

/** The user's drive on one shared score, in the modes it counts in (not lift). */
function applyDrive(score: Score, hours: number | undefined, s: ScoringSettings): Score {
  if (hours === undefined) return score;
  if (score.mode === 'dog') return applyDogDrive(score, hours, s);
  if (score.mode === 'piste') return applyDayTrip(score, hours, s);
  if (score.mode === 'splitboard') return applyTourDrive(score, hours, s);
  return score;
}

/** One user's view of the shared ranking: their drive applied (splitboard, dog and Piste), then ranked again in the same order. */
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
