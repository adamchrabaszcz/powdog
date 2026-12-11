// Small helpers every mode uses: turning measurements into points, collecting reasons, confidence.

import { MODEL_LABELS } from '../open-meteo.ts';
import type { Ground } from '../spots.ts';
import { readingDay } from '../stations.ts';
import type { AvalancheLevel, Confidence, SpotDay } from './types.ts';
import type { ScoringSettings } from './settings.ts';

/** "09:00" for a local hour. */
export const hhmm = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** value / full, clamped to 0–1. */
export const fraction = (value: number, full: number) => Math.max(0, Math.min(1, value / full));

/** One contribution to a score, with the reason a rider would read. */
export interface Part {
  points: number;
  reason: string;
}

export interface Tally {
  parts: Part[];
  /** Safety notes (avalanche): always shown first, and kept even when the day is excluded. */
  notes: string[];
  /** Failed rules that are facts, not judgement calls (dogs banned, no lifts): never a near miss (#54). */
  facts: string[];
  /** Every other hard rule that failed, in the order checked. */
  excludedBecause: string[];
}

export const tally = (): Tally => ({ parts: [], notes: [], facts: [], excludedBecause: [] });
export const add = (t: Tally, points: number, reason: string) => void t.parts.push({ points, reason });
export const note = (t: Tally, text: string) => void t.notes.push(text);
export const exclude = (t: Tally, reason: string, opts: { fact?: boolean } = {}) =>
  void (opts.fact ? t.facts : t.excludedBecause).push(reason);

/**
 * 0–100. Reasons: every failed rule (if any), facts first, then the rest in the order checked; then
 * safety notes; then parts by how much they moved the score. An excluded day keeps the score it would
 * have had without those rules (`scoreIfAllowed`, #54) and how many failed (`failedRules`), unless one
 * of them is a fact.
 */
export function result(t: Tally): {
  score: number;
  excluded: boolean;
  scoreIfAllowed: number | null;
  failedRules: number;
  facts: number;
  notes: number;
  reasons: string[];
} {
  const total = t.parts.reduce((s, p) => s + p.points, 0);
  const score = Math.round(Math.max(0, Math.min(100, total)));
  const facts = t.facts.length;
  const failedRules = facts + t.excludedBecause.length;
  const notes = t.notes.length;
  if (failedRules > 0) {
    const scoreIfAllowed = facts > 0 ? null : score;
    return { score: 0, excluded: true, scoreIfAllowed, failedRules, facts, notes, reasons: [...t.facts, ...t.excludedBecause, ...t.notes] };
  }
  const parts = [...t.parts].sort((a, b) => Math.abs(b.points) - Math.abs(a.points)).map((p) => p.reason);
  return { score, excluded: false, scoreIfAllowed: null, failedRules: 0, facts: 0, notes, reasons: [...t.notes, ...parts] };
}

/** From the models' spread on the snow the score counts (see day.ts). */
export function confidenceOf(snowSpreadMm: number | null, s: ScoringSettings): Confidence {
  if (snowSpreadMm === null) return 'low';
  if (snowSpreadMm < s.confidence.highBelowSpreadMm) return 'high';
  return snowSpreadMm >= s.confidence.lowFromSpreadMm ? 'low' : 'medium';
}

/**
 * Piste's confidence in the sun (#140): how far apart the models are on cloud over the day's sunniest
 * stretch, max − min of their means, percentage points. One model or none can't be checked: low. The
 * reason names the range when it lowers confidence.
 */
export function sunConfidence(modelCloudPct: number[], s: ScoringSettings): { confidence: Confidence; reason: string | null } {
  if (modelCloudPct.length < 2) return { confidence: 'low', reason: 'too few models for the sun to be sure' };
  const [lo, hi] = [Math.round(Math.min(...modelCloudPct)), Math.round(Math.max(...modelCloudPct))];
  const c = s.confidence.piste;
  if (hi - lo < c.highBelowCloudSpreadPct) return { confidence: 'high', reason: null };
  return { confidence: hi - lo >= c.lowFromCloudSpreadPct ? 'low' : 'medium', reason: `models disagree on the sun: ${lo}–${hi}% cloud` };
}

const RANK: Record<Confidence, number> = { high: 2, medium: 1, low: 0 };
/** The less certain of two confidences. */
export const worse = (a: Confidence, b: Confidence): Confidence => (RANK[a] <= RANK[b] ? a : b);

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/**
 * The depth check (#40). With trusted depths (#99, `trustedCm` their mean: ICON-D2 or ICON-EU outside
 * its area, #114, and KNMI, #119): the worse of how far our snowpack (`oursCm`) is from their mean and
 * how far apart they are (`trustedSpreadCm`), the same 10 / 25 cm steps; the other models only cap it at
 * medium when they're `depthOthersCapFromCm` or more from the mean. Not the depth scoring uses: that is
 * often a trusted depth itself (#55), and would only agree with itself (#113 review). Without a trusted
 * depth: how far apart all the models are, and how far ours is from their median. No models, no check.
 * `anchored` (#234): ours started from a station's reading, so ours being far from the models says nothing
 * against it: neither "ours off the models" step counts, the models' own spread still does.
 * The reason always names every model's range and ours, so a disagreement is never hidden.
 */
export function depthConfidence(
  oursCm: number,
  modelsCm: number[],
  s: ScoringSettings,
  trustedCm: number | null = null,
  trustedSpreadCm = 0,
  anchored = false,
): { confidence: Confidence; reason: string | null } {
  if (modelsCm.length === 0) return { confidence: 'high', reason: null };
  const c = s.confidence;
  const lo = Math.min(...modelsCm);
  const hi = Math.max(...modelsCm);
  const step = (gap: number): Confidence => (gap >= c.depthLowFromSpreadCm ? 'low' : gap >= c.depthMediumFromSpreadCm ? 'medium' : 'high');
  let confidence: Confidence;
  if (trustedCm !== null) {
    confidence = anchored ? step(trustedSpreadCm) : worse(step(Math.abs(oursCm - trustedCm)), step(trustedSpreadCm));
    if (modelsCm.some((m) => Math.abs(m - trustedCm) >= c.depthOthersCapFromCm)) confidence = worse(confidence, 'medium');
  } else {
    confidence = step(hi - lo);
    if (!anchored && Math.abs(oursCm - median(modelsCm)) >= c.depthOffMedianCm) confidence = worse(confidence, 'medium');
  }
  const range = lo === hi ? `${Math.round(lo)} cm` : `${Math.round(lo)}–${Math.round(hi)} cm`;
  return { confidence, reason: confidence === 'high' ? null : `snow on the ground uncertain: models say ${range}, ours ${oursCm} cm` };
}

/** How sunny the day is, 0–1, from mean cloud; unknown counts as half. */
export const sunniness = (cloudPct: number | null) => (cloudPct === null ? 0.5 : 1 - fraction(cloudPct, 100));

/** The level when there is one; null for "no bulletin" and for "not available" alike. */
export const knownLevel = (a: AvalancheLevel): number | null => (typeof a === 'number' ? a : null);

/** A rule the bulletin's level failed or a penalty it gave: "avalanche danger 4: …", the one wording `isLevelRule` knows (#186). */
export const levelRule = (level: number, why: string) => `avalanche danger ${level}: ${why}`;
/** Whether a reason is a `levelRule`, so a surface can mark it when its bulletin has ended. */
export const isLevelRule = (reason: string) => /^avalanche danger [1-5]: /.test(reason);

/** The avalanche line of a day whose bulletin isn't out yet (#206): the one wording `isNotOutYetNote` knows. */
const NOT_OUT_YET_NOTE = 'avalanche level not out yet: check the bulletin before going';
/** Whether a reason is the not-out-yet avalanche line, so a surface can say so from the score itself (#206 review). */
export const isNotOutYetNote = (reason: string) => reason === NOT_OUT_YET_NOTE;

/** The avalanche line of a day whose bulletin is out but gives no level (#222): the one wording `isNoLevelNote` knows. */
const NO_LEVEL_NOTE = 'avalanche bulletin out, no level yet: read its text before going';
/** Whether a reason is the no-level avalanche line, so a surface can say so from the score itself (#222). */
export const isNoLevelNote = (reason: string) => reason === NO_LEVEL_NOTE;

/**
 * The avalanche line every mode shows, whatever the score; `notOutYet`: the day's bulletin isn't out yet
 * (#206); `noLevel`: it's out but gives no level (#222).
 */
export function avalancheNote(a: AvalancheLevel, notOutYet = false, noLevel = false): string {
  if (a === null) return 'no avalanche bulletin here: judge the snowpack yourself';
  if (a === 'unknown') return notOutYet ? NOT_OUT_YET_NOTE : noLevel ? NO_LEVEL_NOTE : 'avalanche level not available: check the bulletin before going';
  return `avalanche danger ${a}`;
}

/**
 * The base reason every mode shows; names the model when its depth was used instead of ours (#55), or the
 * station whose reading our snowpack ran forward from (#234): "base 14 cm (measured Wed 9 Dec, Pec pod Sněžkou 816 m, run forward)".
 */
export function baseReason(d: SpotDay): string {
  const { source } = d.depth;
  // Whole cm in words (#234): our snowpack's depth is a float, "72.2 cm" says more than anyone knows.
  const cm = Math.round(d.depth.cm);
  if (source === null) return `base ${cm} cm`;
  if (typeof source === 'object') return `base ${cm} cm (measured ${readingDay(source.at)}, ${source.name} ${source.elevM} m, run forward)`;
  return `base ${cm} cm (${MODEL_LABELS[source]}; ours ${Math.round(d.snowpack.depthCm)})`;
}

const GROUND_WORDS: Record<Ground, string> = { grassy: 'grassy ground', mixed: 'mixed ground', rocky: 'rocky ground', glacier: 'the glacier' };

/**
 * What's under the snow (#41), for the touring modes: below the spot's minimum the day is out; thin snow
 * that is enough only on grass says so, first after the avalanche note, so nobody reads it as off-piste.
 */
export function groundRule(t: Tally, d: SpotDay, s: ScoringSettings): void {
  const min = s.ground.minDepthCm;
  const depth = d.depth.cm;
  const ground = d.spot.ground;
  if (depth < min[ground]) {
    exclude(t, `${depth} cm of snow: too thin to ride on ${GROUND_WORDS[ground]}`);
  } else if (ground === 'grassy' && depth < min.mixed) {
    note(t, d.spot.lifts ? 'thin snow: the runs only, not off-piste; check the resort’s uphill rules' : 'thin snow: the meadows only, not off-piste');
  }
}
