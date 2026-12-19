// Small helpers every mode uses: turning measurements into points, collecting reasons, confidence.

import type { DayLiftStatus } from '../lift-status.ts';
import { MODEL_LABELS } from '../open-meteo.ts';
import type { Ground } from '../spots.ts';
import { SOURCE_LABELS, readingDay } from '../stations.ts';
import type { AvalancheLevel, Confidence, DogWindow, SpotDay } from './types.ts';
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
 * What's open (#252) rules a day out, or only says so (#252 review): a stop at an open resort (wind, a storm) says
 * nothing about the next day, often the best powder day, so a carried one is a line that keeps the score. A resort
 * closed for the season stays out on carried days too: that doesn't change overnight.
 */
export const outOrNote = (t: Tally, open: DayLiftStatus) => (why: string) =>
  open.carried && open.status.status === 'open' ? add(t, 0, why) : exclude(t, why);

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
 * Piste's confidence in the sun (#140): how far apart the models are on the sun share over the day's sunniest
 * stretch (#264), max − min of their means, percentage points. One model or none can't be checked: low. The
 * reason names the range when it lowers confidence.
 */
export function sunConfidence(modelSunPct: number[], s: ScoringSettings): { confidence: Confidence; reason: string | null } {
  if (modelSunPct.length < 2) return { confidence: 'low', reason: 'too few models for the sun to be sure' };
  const [lo, hi] = [Math.round(Math.min(...modelSunPct)), Math.round(Math.max(...modelSunPct))];
  const c = s.confidence.piste;
  if (hi - lo < c.highBelowSunSpreadPct) return { confidence: 'high', reason: null };
  return { confidence: hi - lo >= c.lowFromSunSpreadPct ? 'low' : 'medium', reason: `models disagree on the sun: ${lo}–${hi}% sun` };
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

/** How sunny the day is, 0–1, from the share of sun (#264); unknown counts as half. */
export const sunniness = (sunPct: number | null) => (sunPct === null ? 0.5 : fraction(sunPct, 100));

/** The light from the share of sun (#264, `sky`): 'clear', 'some cloud', else flat light; without data it says so. */
export function visibilityWords(sunPct: number | null, s: ScoringSettings): string {
  if (sunPct === null) return 'no sun data';
  return sunPct >= s.sky.clearFromSunPct ? 'clear' : sunPct >= s.sky.someCloudFromSunPct ? 'some cloud' : 'overcast, flat light';
}

/** The above-the-clouds note (#264): the one wording, which the phone's icons find. */
export const ABOVE_THE_CLOUDS = 'above the clouds';

/**
 * Whether the day's sunniest stretch is above the clouds (#264, `sky`): sun at the top with a sea of low cloud
 * under it, as an inversion has. Never without both numbers.
 */
export function isAboveClouds(w: DogWindow | null, s: ScoringSettings): boolean {
  const low = w?.lowCloudMeanPct ?? null;
  const sun = w?.sunMeanPct ?? null;
  return sun !== null && low !== null && sun >= s.sky.aboveCloudsMinSunPct && low >= s.sky.aboveCloudsMinLowCloudPct;
}

/** Above the clouds as a line in every mode (#264): 0 points and never a rule, so it never changes a score. */
export function aboveCloudsNote(t: Tally, d: SpotDay, s: ScoringSettings): void {
  if (isAboveClouds(d.dogWindow, s)) add(t, 0, ABOVE_THE_CLOUDS);
}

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

/** How every top-depth reason starts (#241): "snow 14 cm at the top", so the phone can find it and give it the top's icon. */
export const TOP_DEPTH_WORDS = /^snow \d+ cm at the top\b/;

/**
 * The snow at the top every snow mode shows ("base" until #241, which meant the top next to the bottom's
 * snow); names the model when its depth was used instead of ours (#55), or the station whose reading our
 * snowpack ran forward from, with what it measured (#234, #241): "snow 20 cm at the top (run forward from Pec
 * pod Sněžkou's 14 cm, 816 m, Wed 9 Dec, SYNOP)".
 */
export function baseReason(d: SpotDay): string {
  const { source } = d.depth;
  // Whole cm in words (#234): our snowpack's depth is a float, "72.2 cm" says more than anyone knows.
  const words = `snow ${Math.round(d.depth.cm)} cm at the top`;
  if (source === null) return words;
  if (typeof source === 'object') {
    return `${words} (run forward from ${source.name}’s ${source.depthCm} cm, ${source.elevM} m, ${readingDay(source.at)}, ${SOURCE_LABELS[source.source]})`;
  }
  return `${words} (${MODEL_LABELS[source]}; ours ${Math.round(d.snowpack.depthCm)})`;
}

const GROUND_WORDS: Record<Ground, string> = { grassy: 'grassy ground', mixed: 'mixed ground', rocky: 'rocky ground', glacier: 'the glacier' };

export type DepthState = 'enough' | 'thin' | 'out';

/**
 * Whether the snow on the ground is enough to ride on it (#241): under the ground's minimum it's `out`; on
 * grassy ground under the mixed minimum `thin` (the meadows or the runs only); else `enough`. The ground rule
 * reads it, so in splitboard and dog the phone's snowpack mark never disagrees with the score. Lift shows the
 * mark too, as information: lift scoring weighs the depth but doesn't apply the rule (#242 review, kept so).
 */
export function depthState(depthCm: number, ground: Ground, s: ScoringSettings): DepthState {
  const min = s.ground.minDepthCm;
  if (depthCm < min[ground]) return 'out';
  return ground === 'grassy' && depthCm < min.mixed ? 'thin' : 'enough';
}

/**
 * What's under the snow (#41), for the touring modes: below the spot's minimum the day is out; thin snow
 * that is enough only on grass says so, first after the avalanche note, so nobody reads it as off-piste.
 */
export function groundRule(t: Tally, d: SpotDay, s: ScoringSettings): void {
  const depth = d.depth.cm;
  const ground = d.spot.ground;
  const state = depthState(depth, ground, s);
  if (state === 'out') {
    exclude(t, `${depth} cm of snow: too thin to ride on ${GROUND_WORDS[ground]}`);
  } else if (state === 'thin') {
    note(t, d.spot.lifts ? 'thin snow: the runs only, not off-piste; check the resort’s uphill rules' : 'thin snow: the meadows only, not off-piste');
  }
}
