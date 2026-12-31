// Scoring weights and thresholds (ADR 0011). The values live in config/scoring.json; the type
// below is checked against that file at compile time, so the two can't drift apart.

import scoringJson from '../../../config/scoring.json' with { type: 'json' };
import type { Model, Variable } from '../open-meteo.ts';
import type { Quality, Surface } from '../snowpack/index.ts';
import type { Ground } from '../spots.ts';

/** What splitboard and dog share in scoring a spot's modelled loops (#340): degrees, and points for the snow at their ends. */
export interface ToursScoring {
  steepDeg: number;
  thinTopPenalty: number;
  thinStartPenalty: number;
}

export interface ScoringSettings {
  daytime: { fromHour: number; toHour: number; timeZone: string };
  /**
   * How much each model counts when the models are blended, per variable (#39). Relative: ICON-D2 at 3
   * with the others at 1 is 3 of 5 shares. A model or variable not listed counts 1.
   */
  modelWeights: Partial<Record<Variable, Partial<Record<Model, number>>>>;
  /**
   * Stand-in → the model it stands in for (#114): ICON-EU fills ICON-D2's empty hours, in the same role
   * (its own weights, depth lift and trusted depth, set alike), and never counts in an hour ICON-D2 has.
   * Snow depth stands in by spot only: inside ICON-D2's area its last depth is carried, never swapped.
   */
  standIns: Partial<Record<Model, Model>>;
  /** How good each new-snow quality is, 0–1. */
  quality: Record<Quality, number>;
  /**
   * Models' spread on the snow water of the 72 h up to 08:00, mm: below `highBelowSpreadMm` is high
   * confidence, from `lowFromSpreadMm` low. 7 and 29 mm are the earlier 5 and 20 cm of Open-Meteo snowfall (#46).
   * The depth check (#40) compares the models' own snow on the ground at 08:00, cm: their spread from
   * `depthMediumFromSpreadCm` is at most medium, from `depthLowFromSpreadCm` low; ours this far or more
   * from their median (`depthOffMedianCm`) is at most medium. Confidence is the worse of the two checks.
   */
  confidence: {
    highBelowSpreadMm: number;
    lowFromSpreadMm: number;
    depthMediumFromSpreadCm: number;
    depthLowFromSpreadCm: number;
    depthOffMedianCm: number;
    /**
     * Models trusted for snow on the ground (#99): where one has a depth, confidence comes from how
     * well our snowpack agrees with their mean and how well they agree with each other (#119), and the
     * others can only cap it at medium.
     */
    depthTrusted: Model[];
    /** Other models this far (cm) from the trusted depth cap confidence at medium: the disagreement still counts. */
    depthOthersCapFromCm: number;
    /**
     * Piste (#140) skips the depth check (resorts make their own snow) and checks the sun instead: the
     * models' sun share on the sunniest stretch (#264), max − min in percentage points, high below
     * `highBelowSunSpreadPct`, low from `lowFromSunSpreadPct`. The snowfall spread still counts.
     */
    piste: { highBelowSunSpreadPct: number; lowFromSunSpreadPct: number };
  };
  lift: {
    weights: { newSnow: number; quality: number; base: number; visibility: number; weekday: number };
    newSnowFullCm: number;
    baseFullCm: number;
    gustCloseKmh: number;
    gustPenalty: number;
    avalanchePenaltyFromLevel: number;
    avalanchePenalty: number;
    /**
     * Untracked (#252): a top lift running above a route still closed (`untracked` in lift-status.ts) adds
     * `untrackedBonus` points, only on a day with `untrackedFromCm` or more of new snow in 72 h.
     */
    untrackedBonus: number;
    untrackedFromCm: number;
  };
  splitboard: {
    weights: { newSnow: number; quality: number; sun: number; base: number; calm: number };
    newSnowFullCm: number;
    baseFullCm: number;
    windPenaltyFromKmh: number;
    windPenalty: number;
    surfacePenalty: Partial<Record<Surface, number>>;
    newSnowOnCrustPenalty: number;
    avalanchePenaltyLevel: number;
    avalanchePenalty: number;
    avalancheExcludeFromLevel: number;
    noBulletinPenalty: number;
    /**
     * A long drive lowers a tour (#203), applied per user by the personal step: up to `freeDriveHours`
     * from the home base costs nothing, each hour beyond costs `drivePenaltyPerHour` points. No limit: a
     * far tour is never out, it only comes after the closer ones.
     */
    freeDriveHours: number;
    drivePenaltyPerHour: number;
    /**
     * The spot's modelled split loops (#340, ADR 0024), only where it has some: at a level of `avalanchePenaltyLevel`
     * or more, every loop reaching `steepDeg` costs `allSteepPenalty` more (stricter only); on a spot with several
     * sides, a loop down the day's side (not open slopes) adds `sideBonus`; no loop topping out in enough snow costs `thinTopPenalty`, the best one's start
     * under the ground's minimum `thinStartPenalty`.
     */
    tours: ToursScoring & { allSteepPenalty: number; sideBonus: number };
  };
  dog: {
    /** The hard rules. `minSunPct` (#264): the least share of sun over the day's sunniest stretch, %. */
    gates: {
      maxAvalancheLevel: number;
      minSunPct: number;
      maxWindKmh: number;
      minTempC: number;
      maxFreshCm: number;
      settledAfterHours: number;
      minBaseCm: number;
    };
    weights: { sun: number; calm: number; base: number; daysAfterStorm: number };
    baseFullCm: number;
    /** Days since the snowfall that score best: from `from` (inclusive) until `until` (exclusive), so 2–4 means days 2 and 3. */
    bestDaysAfterStorm: { from: number; until: number };
    noBulletinPenalty: number;
    /**
     * Length of the day's best stretch, hours (#42): the dog's sun, wind and cold are judged on the sunniest such
     * stretch, and splitboard's and piste's sun (#264).
     */
    windowHours: number;
    /** Longest drive from the home base for a dog day, hours (#43); farther spots are out. */
    maxDriveHours: number;
    /**
     * The spot's modelled split loops (#340, ADR 0024), only where it has some: every loop crossing a park zone
     * that bans dogs costs `banPenalty` (modelled, not ridden: a penalty, not a rule); else a loop without a ban
     * and under `steepDeg` adds `gentleBonus`; the snow at the loops' top and start as splitboard's.
     */
    tours: ToursScoring & { banPenalty: number; gentleBonus: number };
  };
  /**
   * Piste (#106): lift-served, on the groomed runs, for the days without powder. Sun on the day's sunniest
   * stretch (the dog's window, #42), its sun share as visibility too (#264), light wind (none at `calmUntilKmh`
   * and above), the temperature sweet spot (full from `coldFullC` up to `warmFullC`, nothing at
   * `coldZeroC` or `warmZeroC`: hard and icy, or slush), a little fresh snow (`freshFromCm` to
   * `freshUntilCm` in 24 h; more is a powder day), a weekday and the resort's size: its piste km with
   * diminishing returns, √(km ÷ `sizeFullKm`), so 10 km more counts a lot at a small hill and little at a
   * big one. Rain on the snow, then frost, is ice. Frost then sun (#138): the side's snowpack refroze
   * overnight (surface crust at 08:00) and a sunny day warms to `softenFromC` or more, so it softens by
   * mid-morning; scaled by the sun on the sunniest stretch (#264): full at 100%, nothing at or below
   * `frostSunMinSunPct`, so the bonus has no step.
   */
  piste: {
    weights: { sun: number; visibility: number; calm: number; temperature: number; frostThenSun: number; freshSnow: number; weekday: number; size: number };
    sizeFullKm: number;
    calmUntilKmh: number;
    coldZeroC: number;
    coldFullC: number;
    warmFullC: number;
    warmZeroC: number;
    softenFromC: number;
    frostSunMinSunPct: number;
    freshFromCm: number;
    freshUntilCm: number;
    gustCloseKmh: number;
    gustPenalty: number;
    icePenalty: number;
    /**
     * A Piste day is a day trip (#136), applied per user by the personal step: up to `freeDriveHours` from
     * the home base costs nothing, each hour beyond costs `drivePenaltyPerHour` points, and beyond
     * `maxDriveHours` the spot is out for that user.
     */
    freeDriveHours: number;
    drivePenaltyPerHour: number;
    maxDriveHours: number;
  };
  /**
   * The sky, from the sun share on the day's sunniest stretch (#264). Above the clouds: `aboveCloudsMinSunPct` % sun
   * or more with `aboveCloudsMinLowCloudPct` % low cloud or more, a note in every mode that never changes a score.
   * Visibility: 'clear' from `clearFromSunPct` % sun, 'some cloud' from `someCloudFromSunPct` %, else flat light.
   */
  sky: { aboveCloudsMinSunPct: number; aboveCloudsMinLowCloudPct: number; clearFromSunPct: number; someCloudFromSunPct: number };
  /**
   * What's under the snow (#41): the least depth, cm, to tour and ride on each kind of ground.
   * Splitboard and dog modes exclude a spot below it; lift mode keeps its own base weight.
   */
  ground: { minDepthCm: Record<Ground, number> };
  /**
   * Which models' own snow depth may lift ours when it's deeper (#55). ICON-D2's starts from DWD's snow
   * analysis (station reports, satellite), as does ICON-EU's, its stand-in outside its area (#114); past its
   * horizon its last value is carried forward with our change.
   */
  depth: {
    liftFrom: Partial<Record<Model, boolean>>;
    /**
     * Models whose snow depth scoring leaves out on some ground (#119): KNMI's glacier cells keep ~50 cm
     * through the summer, so on a glacier it overstates this season's snow. History keeps it.
     */
    ignoreOn: Partial<Record<Model, Ground[]>>;
  };
  /**
   * Our rain/snow split at the spot's height (#122). Open-Meteo moves the temperature to the summit but
   * keeps each model's split, made for its lower, warmer cell: rain at −7 °C. Per model and hour, its
   * `precipitation` is snow water when its freezing level is at or below the summit plus
   * `freezingLevelMarginM` (snow can survive some way below the 0 °C level) and the summit is below
   * `snowBelowC`, otherwise rain (warm air aloft: rain, or freezing rain, a crust). A model without a
   * freezing level takes the other models' median. Models in `dropColdRain` keep their own snow: their cold
   * rain only stops counting as rain (DMI's totals run about 1.7 times the global models'; its cold rain
   * as snow overshot every trusted depth).
   */
  split: { snowBelowC: number; freezingLevelMarginM: number; dropColdRain: Model[] };
  /**
   * The snow at a spot's base (#231, ADR 0016): the top's weather moved down, its temperature raised by
   * `lapseRateCPer100m` °C per 100 m, then our split and snowpack at the base's height. Shown as
   * approximate; scores don't read it.
   */
  base: { lapseRateCPer100m: number };
  /**
   * Measured snow depth (#234, ADR 0017): a station's reading is used while it's at most `maxReadingAgeDays`
   * old (ČHMÚ's are already 2 days behind); older, or from the future, it's left out, never shown as current.
   * An anchor's reading more than `maxAnchorGapCm` from our own depth at its hour (a sensor reading wrong, a
   * drift) doesn't anchor: it's shown, marked far from our model.
   */
  stations: { maxReadingAgeDays: number; maxAnchorGapCm: number };
  /**
   * What's open at a resort (#252, ADR 0018), from LiftRadar: a status more than `maxAgeHours` old at the run's
   * time is left out, never shown as current. It applies on its own local date, and is carried, marked so, to the
   * next `carryDays` dates. The top lifts are those whose top is within `topLiftWithinM` of the highest lift's
   * (unless the spot names them), and a route ending that high is in the high terrain.
   */
  openStatus: { maxAgeHours: number; carryDays: number; topLiftWithinM: number };
  /** The drive-time estimate until real routing (#43): straight-line km × `roadFactor` ÷ `averageKmh`. */
  drive: { roadFactor: number; averageKmh: number };
  /**
   * Nearby (#248): under each day's picks, the best spots within `maxDriveHours` of the home base (inclusive,
   * the same estimate as `driveTable`) that aren't in the top picks, when a top pick is farther. Scores and
   * the ranking don't read it.
   */
  nearby: { maxDriveHours: number };
  /**
   * Pick alerts (#83): a user's best pick per mode for the first `days` days, at `minScore` or more, and
   * not low confidence unless `allowLowConfidence`; at most `maxPerRun` messages from one run, at ntfy
   * `priority` (1–5). Avalanche alerts (#187): a watched spot's level at `avalancheFrom` or more, as many and as
   * loud as pick alerts.
   */
  alerts: { minScore: number; days: number; allowLowConfidence: boolean; maxPerRun: number; priority: number; avalancheFrom: number };
  /**
   * Snowfall heads-up (#84): at least `minCm48h` of new snow in two days at some spot of a range; once per
   * snowfall, and one update when the forecast grows to `updateFactor` times what was announced; at most
   * `maxPerRun` ranges from one run, the snowiest first.
   */
  snowAlerts: { minCm48h: number; updateFactor: number; maxPerRun: number };
  /**
   * A storm (#196): days in a row on a Snow card's strip, each a forecast day with `forecastDayMinCm` or
   * more (the models blended) or a plan-ahead day whose runs' median is `planDayMinCm` or more; a day below,
   * or without figures, ends it. Plan ahead's bar is higher: at 1 cm most ranges had an 11-day "storm".
   * The heads-up's words cover the forecast's storm around its 48 h, by `forecastDayMinCm`.
   */
  snowStorm: { forecastDayMinCm: number; planDayMinCm: number };
  /**
   * Plan ahead (#6, #142): the ECMWF ensemble for `days` days; from day `fromDay` (today is 1), per range
   * the two days in a row with the best chance, across its runs, of `minCm48h` or more; shown from
   * `minChancePct`. Its last day ends at 12:00 UTC, so the last complete day is `days` − 1. Read once a
   * day (#144); shown until `maxAgeHours` old, then left out rather than shown stale. A phone heads-up
   * (#146) from `alert.fromPct`, once per snowfall, again only when it rises to `alert.againFromPct`; at most
   * `alert.maxPerRun` a run, at ntfy `alert.priority`. Per day too (#178), for the phone page's strip: each
   * spot's likely cm, the snowier runs' cm and the chance of `dayMinCm` or more that day.
   */
  planAhead: {
    days: number;
    fromDay: number;
    minCm48h: number;
    dayMinCm: number;
    minChancePct: number;
    maxAgeHours: number;
    alert: { fromPct: number; againFromPct: number; maxPerRun: number; priority: number };
  };
  /**
   * Days 1–3 from the short-range ensembles (#102): ICON-D2-EPS for `d2Days` UTC days where it covers a
   * spot, ICON-EU-EPS for `euDays` everywhere, their runs pooled. A run agrees with the score's snow when its
   * snow still to fall is within `agreeWithinPct` % or `agreeWithinCm` of the models'; from `highFromPct` %
   * of the runs agreeing, confidence stays high, below `lowBelowPct` % it's low, medium between. Fewer
   * than `minRuns` runs covering the hours: no say.
   */
  shortRange: { d2Days: number; euDays: number; minRuns: number; agreeWithinPct: number; agreeWithinCm: number; highFromPct: number; lowBelowPct: number };
}

// JSON reads as plain strings: only `depthTrusted`, the stand-in targets, the ignored grounds and the
// split's models are narrowed, the rest of the file stays checked by its shape. settings.test.ts checks
// every name in it.
export const DEFAULT_SCORING: ScoringSettings = {
  ...scoringJson,
  standIns: scoringJson.standIns as ScoringSettings['standIns'],
  confidence: { ...scoringJson.confidence, depthTrusted: scoringJson.confidence.depthTrusted as Model[] },
  depth: { ...scoringJson.depth, ignoreOn: scoringJson.depth.ignoreOn as ScoringSettings['depth']['ignoreOn'] },
  split: { ...scoringJson.split, dropColdRain: scoringJson.split.dropColdRain as Model[] },
};

/** Settings with some values replaced, one level deep per section, for tuning and tests. */
export function withOverrides(overrides: { [K in keyof ScoringSettings]?: Partial<ScoringSettings[K]> } = {}): ScoringSettings {
  const out = { ...DEFAULT_SCORING };
  for (const key of Object.keys(overrides) as (keyof ScoringSettings)[]) {
    Object.assign(out, { [key]: { ...DEFAULT_SCORING[key], ...overrides[key] } });
  }
  return out;
}
