// Shapes for scoring a spot on a day for one riding mode (#23, rules on the issue).

import type { DayLiftStatus } from '../lift-status.ts';
import type { Model } from '../open-meteo.ts';
import type { Snowpack } from '../snowpack/index.ts';
import type { DogRule, Exposure, Ground } from '../spots.ts';
import type { ByHeight, StationNote, StationSource } from '../stations.ts';
import type { SplitLoop } from '../tours-builds.ts';
import type { Side } from './side.ts';

/** The station a depth started from (#234, ADR 0017): our snowpack anchored on its reading, run forward. */
export interface DepthStation {
  kind: 'station';
  name: string;
  elevM: number;
  /** When it measured, ISO UTC. */
  at: string;
  source: StationSource;
  /** What it measured, cm (#241: the top's line names the reading it ran forward from). */
  depthCm: number;
}

export type Mode = 'lift' | 'splitboard' | 'dog' | 'piste';
export const MODES: readonly Mode[] = ['lift', 'splitboard', 'dog', 'piste'];
/** The modes that chase fresh snow; Piste (#106) is for the days without it. */
export const POWDER_MODES: readonly Mode[] = ['lift', 'splitboard', 'dog'];

export type Confidence = 'high' | 'medium' | 'low';

/**
 * The day's avalanche danger: an EAWS level 1–5; `null` where the spot has no bulletin at all;
 * `'unknown'` where a bulletin exists but its level isn't available (not loaded yet, late or stale).
 * The last two are never confused: "no bulletin here" would be false for a spot that has one.
 */
export type AvalancheLevel = number | null | 'unknown';

/** Weather in the daytime window (08:00–16:00 local), models blended. null where no model had a value. */
export interface DaytimeWeather {
  windMaxKmh: number | null;
  gustMaxKmh: number | null;
  /** Total cloud, every layer, %: the day facts' cloud; the sun is read from `sunMeanPct`. */
  cloudMeanPct: number | null;
  /**
   * The share of each hour in sun, %, its mean (#264): each model's from its minutes of sun, blended; an hour
   * no model has them for counts 100 − its blended cloud. null where neither.
   */
  sunMeanPct: number | null;
  tempMinC: number | null;
  /** The warmest hour, for slush on the pistes (#106). */
  tempMaxC: number | null;
}

/**
 * The day's best stretch (#42): the `windowHours` in a row with the most sun (#264), local hours, and its weather.
 * The dog, splitboard and piste score their sun on it.
 */
export interface DogWindow extends DaytimeWeather {
  /** Local hour the window starts, e.g. 8 for 08:00. */
  fromHour: number;
  /** Local hour it ends, e.g. 12 for 12:00. */
  toHour: number;
  /**
   * Each model's mean sun share over the window, %, for Piste's confidence (#140, #264): only models with a
   * value for every hour of it; a model without minutes of sun counts 100 − its cloud. Optional: absent means none.
   */
  modelSunPct?: number[];
  /**
   * The low cloud over the window, %, models blended (#264): with sun at the top, a sea of cloud below it ("above
   * the clouds"). Optional: absent or null means no data.
   */
  lowCloudMeanPct?: number | null;
}

/** Everything scoring needs about one spot on one day. Built by the pipeline; scoring only reads it. */
export interface SpotDay {
  /**
   * The spot. `sides`: how many sides it's ridden on (#68, its `exposure`), absent: one. `topM`: its top's height, m
   * a.s.l., where `depth` is (#340: the snow at a modelled loop's ends); absent: unknown, snow everywhere the top's.
   */
  spot: { id: string; name: string; lifts: boolean; dogs: DogRule; ground: Ground; pisteKm?: number; liftCount?: number; sides?: number; topM?: number };
  /** Local date, YYYY-MM-DD. */
  date: string;
  /** 0 = Sunday … 6 = Saturday, local. */
  weekday: number;
  /** The snowpack at the start of the day (08:00 local). */
  snowpack: Snowpack;
  /** Hours since the last snowfall worth counting at 08:00, or null if none in the window. */
  hoursSinceSnowfall: number | null;
  daytime: DaytimeWeather;
  /** What falls in the daytime window (#176), for the phone page's icons; scoring doesn't read it. Optional: absent means unknown. */
  precip?: { snowCm: number | null; rainMm: number | null };
  /** The sunniest stretch of the day and its weather (#42, #264); null when no hour has sun or cloud data. */
  dogWindow: DogWindow | null;
  /**
   * How far apart the models are on the snow the score counts: the 72 h up to 08:00 that morning,
   * max − min of their snow water totals, mm. null when fewer than two models cover that window.
   */
  snowSpreadMm: number | null;
  /**
   * How many short-range ensemble runs agree with the models on the snow still to fall in that window
   * (#102). Absent or null: no say (nothing left to fall, too few runs, or no ensemble read).
   */
  runsAgree?: { agree: number; runs: number } | null;
  /** Each model's own snow on the ground at 08:00 that morning, cm (#40); models without a value left out. A 0 counts. */
  modelDepthsCm: number[];
  /**
   * The snow on the ground of the models trusted for depth (#99, `confidence.depthTrusted`: ICON-D2 or its
   * stand-in ICON-EU, and KNMI) at 08:00, cm, their mean, carried past their horizon; null where none has
   * one. Optional: absent means none.
   */
  trustedDepthCm?: number | null;
  /** How far apart the trusted depths are, max − min, cm (#119); 0 with one, null with none. Optional: absent means 0. */
  trustedSpreadCm?: number | null;
  /**
   * The snow on the ground scoring uses at 08:00, cm (#55): our snowpack's depth, or a model's where it
   * is deeper (`source` names that model; null when it's ours). Where a station anchors the top (#234), our
   * snowpack from its reading, run forward, and `source` names the station; no model lifts it that day.
   * Base scores, the ground minimums and the dog's "settled on a base" read this; new snow, quality and
   * surface stay from `snowpack`.
   */
  depth: { cm: number; source: Model | DepthStation | null };
  /** Level 1–5, null (no bulletin for this spot) or 'unknown' (a bulletin exists, its level isn't available). */
  avalancheLevel: AvalancheLevel;
  /** An 'unknown' level whose bulletin isn't out yet (#206, `bulletinNotOutYet`): not less certain, just later. Absent: no. */
  avalancheNotOutYet?: boolean;
  /** An 'unknown' level whose bulletin is out but gives no level (#222, EAWS "no rating"): no penalty, its text to read. Absent: no. */
  avalancheNoLevel?: boolean;
  /** The side this day is scored on (#68); the snowpack is that side's. Absent: one side, nothing to say. */
  side?: Side;
  /**
   * The snow at the spot's base (#231, ADR 0016), the same on every side: its height, m; our snowpack there at
   * 08:00, cm, from the top's weather moved down; how far down the day's new snow falls, m (absent without
   * snowing hours). Approximate, for the views and for the snow at a modelled loop's start and top in splitboard and
   * dog (#340, `snowAtM`). Absent: no base below the top.
   */
  base?: { heightM: number; depthCm: number; snowFromM?: number };
  /**
   * The spot's modelled split loops (#340, ADR 0024), from its live build's summary in config/tours-builds.json, the
   * same every day. Splitboard and dog read them. Absent: no tours model or no summary yet; nothing changes then.
   */
  tours?: { split: SplitLoop[] };
  /**
   * The stations' readings for this spot (#234, ADR 0017), the same every day: the top's and the base's, each
   * saying whether it anchors our snowpack there. Scoring reads `depth` instead. Absent: none usable.
   */
  stations?: ByHeight<StationNote>;
  /**
   * What's open at the spot's resort that day (#252, ADR 0018): the status on its own date, or carried from it
   * (`carried`) for `openStatus.carryDays`. Lift powder and Piste read it. Absent: no status for that day.
   */
  liftStatus?: DayLiftStatus;
}

export interface Score {
  spotId: string;
  date: string;
  mode: Mode;
  /** 0–100; 0 when excluded. */
  score: number;
  /** A hard rule failed; `reasons` says which. */
  excluded: boolean;
  /**
   * For an excluded day: the score it would have had without the rule, so the report can show the
   * closest misses (#54). null when not excluded, or when the rule is a fact (dogs banned, no lifts).
   */
  scoreIfAllowed: number | null;
  /** How many hard rules failed; they lead `reasons`, facts first, then in the order checked. 0 when not excluded. */
  failedRules: number;
  /** How many of the failed rules are facts (dogs banned, no lifts); they come first. */
  facts: number;
  /** How many safety notes come right after the failed rules (they lead `reasons` when not excluded). */
  notes: number;
  confidence: Confidence;
  /** Why confidence is lower than the snowfall alone says, e.g. the models' snow on the ground disagreeing (#40); null if nothing to add. */
  confidenceWhy: string | null;
  /** The day's avalanche danger, as in SpotDay, on every score, excluded or not, so no view can drop it. */
  avalancheLevel: AvalancheLevel;
  /** The side this score is for (#68), so a picture of its snow shows that side's (#176). Absent: the day had no side. */
  side?: Exposure;
  /** Plain words: every failed rule if any, then the avalanche note, then the rest by weight. */
  reasons: string[];
}

/** Scores per mode and date, best first: the shared run's output, and each user's view of it (#61, ADR 0012). */
export type Ranking = Record<Mode, Record<string, Score[]>>;
