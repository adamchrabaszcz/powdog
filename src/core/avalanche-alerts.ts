// Avalanche alerts (#187): after a run, tell a user when the danger at a spot they'd go to rises to
// `alerts.avalancheFrom` or more, once per rise. Plain TypeScript, no I/O: the Worker remembers what was
// sent and sends the messages.

import { bulletinEnded, problemWords } from './avalanche.ts';
import { MODE_TITLE, dayAfter, dayLabel, fitTitle, localDate, timeLabel } from './labels.ts';
import { DEFAULT_SCORING, MODES, type Mode, type Score, type ScoringSettings } from './scoring/index.ts';
import { isLevelRule } from './scoring/parts.ts';
import type { LatestView } from './serve.ts';

export interface AvalancheAlert {
  spotId: string;
  /** The level told: remembered once it's sent, so the same level isn't told again. */
  level: number;
  /** Under 40 characters, so it reads on a watch (ADR 0007). */
  title: string;
  message: string;
}

export interface AvalancheNews {
  /** To send, the highest level first, at most `alerts.maxPerRun`. */
  alerts: AvalancheAlert[];
  /** What to remember before any of `alerts` goes out: spot → the level last told, while it stays at the bar. */
  remember: Record<string, number>;
}

const LEVEL_WORDS = ['', 'low', 'moderate', 'considerable', 'high', 'very high'];

/** A spot's highest level on the days looked at, read from a valid bulletin, with the score that says so. */
interface Reading {
  level: number;
  score: Score;
}

/** The higher level wins; at the same level, the earlier day. */
const higher = (a: Reading | undefined, b: Reading) => (!a || b.level > a.level || (b.level === a.level && b.score.date < a.score.date) ? b : a);

/**
 * New avalanche alerts from one user's view of a run, for today and tomorrow. A spot is watched when it's
 * one of the user's picks in some mode, or a near miss the level put out (the dog's spot at level 3), so a
 * rising danger never hides the spot it's about. Its level counts only from a bulletin still valid; a spot
 * is told once per rise to the bar or above, again only when it rises above the level remembered, which a
 * valid lower reading lowers; it's forgotten once a valid bulletin puts it below the bar (an ended or unrated one changes nothing, so the evening's expiry doesn't
 * repeat the alert). Nothing from an out-of-date run.
 */
export function avalancheAlerts(view: LatestView, sent: Readonly<Record<string, number>>, now: number, s: ScoringSettings = DEFAULT_SCORING): AvalancheNews {
  const remember = { ...sent };
  if (view.outOfDate) return { alerts: [], remember };
  const today = localDate(now, s.daytime.timeZone);
  const days = new Set([today, dayAfter(today)]);

  // Every spot's highest valid level these days, and which modes watch it.
  const all: Record<string, Reading> = {};
  const watched: Record<string, Reading> = {};
  const picked: Record<string, Set<Mode>> = {};
  const putOut: Record<string, Set<Mode>> = {};
  for (const mode of MODES) {
    for (const day of (view.modes[mode] ?? []).filter((d) => days.has(d.date))) {
      const outByLevel = day.nearMisses.filter((m) => m.reasons.slice(0, m.failedRules).some(isLevelRule));
      for (const score of [...day.picks, ...day.nearMisses]) {
        if (typeof score.avalancheLevel !== 'number' || bulletinEnded(view.avalanche, score, now)) continue;
        const r = { level: score.avalancheLevel, score };
        all[score.spotId] = higher(all[score.spotId], r);
        const isPick = day.picks.includes(score);
        if (!isPick && !outByLevel.includes(score)) continue;
        watched[score.spotId] = higher(watched[score.spotId], r);
        ((isPick ? picked : putOut)[score.spotId] ??= new Set()).add(mode);
      }
    }
  }

  // Below the bar on a valid bulletin: the next rise is news again. Lower but still at it: remembered lower,
  // so rising back (4, then 3, then 4) is told, "up from 3" (#191 review).
  for (const [spotId, r] of Object.entries(all)) {
    if (r.level < s.alerts.avalancheFrom) delete remember[spotId];
    else if (remember[spotId] !== undefined && r.level < remember[spotId]) remember[spotId] = r.level;
  }

  const out: AvalancheAlert[] = [];
  for (const [spotId, { level, score }] of Object.entries(watched)) {
    const before = remember[spotId];
    if (level < s.alerts.avalancheFrom || (before !== undefined && level <= before)) continue;
    const name = view.spotNames[spotId] ?? spotId;
    const bulletin = view.avalanche?.[spotId]?.[score.date];
    const modes = (set: Set<Mode> | undefined) => MODES.filter((m) => set?.has(m)).map((m) => MODE_TITLE[m]).join(', ');
    const message = [
      `Avalanche danger ${level} (${LEVEL_WORDS[level]}) at ${name}, ${dayLabel(score.date)}${before !== undefined ? `, up from ${before}` : ''}.`,
      ...(bulletin?.problems ?? []).map(problemWords),
      ...(picked[spotId] ? [`In your picks for ${modes(picked[spotId])}.`] : []),
      ...(putOut[spotId] ? [`Out for ${modes(putOut[spotId])} because of it.`] : []),
      `Bulletin for ${dayLabel(score.date)}${bulletin ? `, valid until ${timeLabel(Date.parse(bulletin.until), s.daytime.timeZone)}` : ''}: check it before going.`,
    ].join('\n');
    out.push({ spotId, level, title: fitTitle('⚠ ', name, `: danger ${level} ${dayLabel(score.date).split(' ')[0]}`), message });
  }
  // A storm can raise many spots at once: the highest few, so the phone doesn't buzz a dozen times.
  out.sort((a, b) => b.level - a.level || a.spotId.localeCompare(b.spotId));
  return { alerts: out.slice(0, s.alerts.maxPerRun), remember };
}
