// Avalanche danger from the EAWS bulletins (#185, ADR 0004): CAAML v6 JSON, one file per feed and day.
// Plain TypeScript, no I/O: the collector fetches, this reads. A level is never guessed: a bulletin
// without a rating, an expired one or a missing one leaves the spot 'unknown'.

import { dayAfter, dayLabel, localDate } from './labels.ts';
import type { AvalancheLevel, Score } from './scoring/index.ts';
import { DEFAULT_SCORING, type ScoringSettings } from './scoring/settings.ts';
import type { Spot } from './spots.ts';

/** One danger rating: a level and its height band. A split day's two halves are two ratings; the highest counts. */
export interface Rating {
  /** 1–5; null without a level: either no snow (no danger there), or not rated (nobody assessed it). */
  level: 1 | 2 | 3 | 4 | 5 | null;
  /** "No rating", or no value at all: nobody assessed this band, so a spot it reaches is 'unknown' (#188 review). "No snow" isn't. */
  unrated: boolean;
  /** Metres; null where the bulletin gives none or says "treeline", which has no height here. */
  lowerM: number | null;
  upperM: number | null;
  /** The bulletin's band said "treeline": its height is unknown, so it counts for every spot. */
  treeline: boolean;
}

/** The EAWS avalanche problems a card draws (#186); "no distinct problem" and "favourable situation" aren't problems. */
export const PROBLEM_TYPES = ['new_snow', 'wind_slab', 'persistent_weak_layers', 'wet_snow', 'gliding_snow', 'cornices'] as const;
export type ProblemType = (typeof PROBLEM_TYPES)[number];

/** The eight aspects, clockwise from north: the order a problem's aspects are kept and drawn in. */
export const ASPECTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export type Aspect = (typeof ASPECTS)[number];

/** A height bound: metres, "treeline" (no height here), or null for none. */
export type Bound = number | 'treeline' | null;

/** One avalanche problem of a bulletin (#186): its kind, the slopes it's on and its height band. */
export interface Problem {
  type: ProblemType;
  /** Clockwise from north; empty when the bulletin names none. */
  aspects: Aspect[];
  lower: Bound;
  upper: Bound;
}

/** A problem's name, short: under its icon, and in an alert (#186, #187). */
export const PROBLEM_NAMES: Record<ProblemType, string> = {
  new_snow: 'New snow',
  wind_slab: 'Wind slab',
  persistent_weak_layers: 'Weak layer',
  wet_snow: 'Wet snow',
  gliding_snow: 'Gliding snow',
  cornices: 'Cornices',
};

const ASPECT_WORDS: Record<Aspect, string> = { N: 'north', NE: 'north-east', E: 'east', SE: 'south-east', S: 'south', SW: 'south-west', W: 'west', NW: 'north-west' };

const boundWords = (b: Bound) => (b === 'treeline' ? 'treeline' : `${b} m`);

/** A problem's heights, short: "2400 m+", "1600–2400 m", "below 1800 m", "treeline+"; empty at every height. */
export function bandLabel(p: Pick<Problem, 'lower' | 'upper'>): string {
  if (p.lower !== null && p.upper !== null) return p.lower === 'treeline' || p.upper === 'treeline' ? `${boundWords(p.lower)}–${boundWords(p.upper)}` : `${p.lower}–${p.upper} m`;
  if (p.lower !== null) return `${boundWords(p.lower)}+`;
  if (p.upper !== null) return `below ${boundWords(p.upper)}`;
  return '';
}

/** A problem in words: "Wind slab, on north, north-east slopes, 2000–2800 m"; the one wording for screen readers and alerts. */
export function problemWords(p: Problem): string {
  const band = bandLabel(p);
  const slopes = p.aspects.length ? `on ${p.aspects.map((a) => ASPECT_WORDS[a]).join(', ')} slopes` : 'slopes not given';
  return `${PROBLEM_NAMES[p.type]}, ${slopes}${band ? `, ${band.replace('+', ' and above')}` : ', at every height'}`;
}

/** One bulletin: the micro-regions it covers, when it's valid, its ratings and problems. */
export interface Bulletin {
  regions: string[];
  /** ISO times with a zone. */
  from: string;
  until: string;
  ratings: Rating[];
  problems: Problem[];
}

/** A spot's level for one day, with the bulletin's validity (#186 checks it when served). */
export interface AvalancheReading {
  level: AvalancheLevel;
  /**
   * The bulletin covers the spot but no band reaching it gives a level: no_rating, text only, or only no snow
   * (#222). Absent: it gives one, or partly (a rated band and an unrated one is 'unknown' without this, #188).
   */
  noLevel?: true;
  from: string;
  until: string;
  /** The bulletin's problems that reach the spot's heights, one per type (#186). Absent from a run before it. */
  problems?: Problem[];
  /**
   * The rated bands reaching the spot when, in metres, they leave part of its base–top unrated (#231, ADR 0016):
   * their highest level and the union of their bounds (null: open that way), whether the rest is "no rating" or
   * not mentioned. Absent: rated at every height, nothing rated, a "treeline" band, or a run before it. For
   * `bandWords` only: `level` and `noLevel` never read it.
   */
  rated?: RatedBand;
}

/** The band a bulletin rates at a spot that doesn't cover its heights (#231). */
export interface RatedBand {
  level: NonNullable<Rating['level']>;
  lowerM: number | null;
  upperM: number | null;
}

/** spot id → local date → the reading; a spot or day without a bulletin isn't there. */
export type AvalancheTable = Record<string, Record<string, AvalancheReading>>;

/**
 * Whether a day's bulletin simply isn't out yet (#206): no reading for a date after the run's own local date
 * (`today`), as the services publish the next day's in the afternoon. `readings` are the spot's by date, from
 * bulletins that were read; a missing one today stays a missing bulletin. Tomorrow's counts only when today's
 * was read: a failed fetch reads like an unpublished file, and today's reading shows the feed was up (#206 review).
 */
export const bulletinNotOutYet = (readings: Record<string, unknown> | undefined, date: string, today: string): boolean =>
  date > today && readings?.[date] === undefined && (date !== dayAfter(today) || readings?.[today] !== undefined);

const LEVELS: Record<string, Rating['level']> = { low: 1, moderate: 2, considerable: 3, high: 4, very_high: 5 };

/** The bulletin file of `feed` for a local date (ADR 0004). */
export const bulletinUrl = (feed: string, date: string) => `https://static.avalanche.report/eaws_bulletins/${date}/${date}-${feed}.json`;

/** The feeds the catalogue names, each once. */
export const feedsOf = (spots: Spot[]) => [...new Set(spots.flatMap((s) => (s.avalanche ? [s.avalanche.feed] : [])))].sort();

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const metres = (v: unknown) => (typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : typeof v === 'number' ? v : null);

/**
 * A feed's bulletins from its CAAML v6 JSON. Anything it can't read (no regions, no times) is left out;
 * a rating it can't read is a rating without a level, so it can only ever make a spot 'unknown'.
 */
export function parseBulletins(json: unknown): Bulletin[] {
  if (!isObject(json) || !Array.isArray(json.bulletins)) return [];
  return json.bulletins.flatMap((b): Bulletin[] => {
    if (!isObject(b) || !Array.isArray(b.regions) || !isObject(b.validTime)) return [];
    const regions = b.regions.flatMap((r) => (isObject(r) && typeof r.regionID === 'string' ? [r.regionID] : []));
    const { startTime, endTime } = b.validTime;
    if (!regions.length || typeof startTime !== 'string' || typeof endTime !== 'string') return [];
    const ratings = (Array.isArray(b.dangerRatings) ? b.dangerRatings : []).map((r): Rating => {
      const e = isObject(r) && isObject(r.elevation) ? r.elevation : {};
      const value = isObject(r) && typeof r.mainValue === 'string' ? r.mainValue : null;
      const level = value === null ? null : (LEVELS[value] ?? null);
      return {
        level,
        unrated: level === null && value !== 'no_snow',
        lowerM: metres(e.lowerBound),
        upperM: metres(e.upperBound),
        treeline: e.lowerBound === 'treeline' || e.upperBound === 'treeline',
      };
    });
    return [{ regions, from: startTime, until: endTime, ratings, problems: parseProblems(b.avalancheProblems) }];
  });
}

const bound = (v: unknown): Bound => (v === 'treeline' ? 'treeline' : metres(v));

/** A bulletin's problems; a kind it doesn't know is left out, as is an aspect, never a guess. */
function parseProblems(v: unknown): Problem[] {
  return (Array.isArray(v) ? v : []).flatMap((p): Problem[] => {
    if (!isObject(p) || !(PROBLEM_TYPES as readonly unknown[]).includes(p.problemType)) return [];
    const named = new Set(Array.isArray(p.aspects) ? p.aspects : []);
    const e = isObject(p.elevation) ? p.elevation : {};
    return [{ type: p.problemType as ProblemType, aspects: ASPECTS.filter((a) => named.has(a)), lower: bound(e.lowerBound), upper: bound(e.upperBound) }];
  });
}

/** Does a band reach the spot, anywhere between its base and its top? A "treeline" bound has no height here, so it does. */
const bandReaches = (lower: Bound, upper: Bound, spot: Spot) =>
  lower === 'treeline' || upper === 'treeline' || ((lower === null || lower <= spot.topElevationM) && (upper === null || upper >= spot.baseElevationM));

/**
 * One bound for several (`low`: the lower bounds, else the upper): the same one kept; numbers widened, the
 * lowest lower and the highest upper; anything else (none, or a mix with "treeline") none, the wider band.
 */
function merged(bounds: Bound[], low: boolean): Bound {
  if (bounds.every((b) => b === bounds[0])) return bounds[0]!;
  if (bounds.some((b) => typeof b !== 'number')) return null;
  return (low ? Math.min : Math.max)(...(bounds as number[]));
}

/** The problems reaching the spot, one per type in EAWS order, their aspects and bands merged. */
function problemsFor(spot: Spot, bulletins: Bulletin[]): Problem[] {
  const reaching = bulletins.flatMap((b) => b.problems.filter((p) => bandReaches(p.lower, p.upper, spot)));
  return PROBLEM_TYPES.flatMap((type): Problem[] => {
    const of = reaching.filter((p) => p.type === type);
    if (!of.length) return [];
    const aspects = new Set(of.flatMap((p) => p.aspects));
    return [{ type, aspects: ASPECTS.filter((a) => aspects.has(a)), lower: merged(of.map((p) => p.lower), true), upper: merged(of.map((p) => p.upper), false) }];
  });
}

/** Does a rating's height band reach the spot, anywhere between its base and its top? */
const reaches = (r: Rating, spot: Spot) => r.treeline || bandReaches(r.lowerM, r.upperM, spot);

/**
 * A spot's reading for a local date from its feed's bulletins, or null when none covers it. A bulletin
 * counts when it names the spot's region (its exact micro-region, from the catalogue; #31) and is valid at
 * midday of that date. Of the ratings that reach the spot's heights,
 * the highest level: the safe side (#185). Any of them not rated, or none with a level: 'unknown', never a
 * guess, nor a level lower than the service gave (#188 review); a band of no snow doesn't count.
 */
export function readingFor(spot: Spot, bulletins: Bulletin[], date: string, s: ScoringSettings = DEFAULT_SCORING): AvalancheReading | null {
  const region = spot.avalanche?.region;
  if (!region) return null;
  const midday = (() => {
    // Midday in the daytime window, local; one hour either side of a clock change doesn't matter here.
    for (let h = 0; h < 48; h++) {
      const t = Date.parse(`${date}T00:00:00Z`) + h * 3_600_000;
      if (localDate(t, s.daytime.timeZone) === date && new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: s.daytime.timeZone }).format(t) === '12') return t;
    }
    return Date.parse(`${date}T11:00:00Z`);
  })();
  const covering = bulletins.filter(
    (b) => b.regions.includes(region) && Date.parse(b.from) <= midday && midday < Date.parse(b.until),
  );
  if (!covering.length) return null;
  const reaching = covering.flatMap((b) => b.ratings.filter((r) => reaches(r, spot)));
  const known = reaching.flatMap((r) => (r.level === null ? [] : [r.level]));
  const unrated = reaching.some((r) => r.unrated);
  // The validity of the bulletins used: the latest start and the earliest end, so none is shown past its own.
  const from = covering.map((b) => b.from).sort((a, b) => Date.parse(b) - Date.parse(a))[0]!;
  const until = covering.map((b) => b.until).sort((a, b) => Date.parse(a) - Date.parse(b))[0]!;
  const level = known.length && !unrated ? (Math.max(...known) as NonNullable<Rating['level']>) : 'unknown';
  const rated = ratedBand(reaching, spot);
  return { level, ...(known.length === 0 && { noLevel: true as const }), from, until, problems: problemsFor(spot, covering), ...(rated && { rated }) };
}

/**
 * The rated ratings' band when it leaves part of the spot unrated (#231, ADR 0016): the union of their bounds
 * (a bound none gives is open) and their highest level, when it starts above the base or ends below the top.
 * Null when it covers the spot, nothing is rated, or a band says "treeline": no height to compare with.
 */
function ratedBand(reaching: Rating[], spot: Spot): RatedBand | null {
  const rated = reaching.filter((r) => r.level !== null);
  if (!rated.length || rated.some((r) => r.treeline)) return null;
  const lowerM = rated.some((r) => r.lowerM === null) ? null : Math.min(...rated.map((r) => r.lowerM!));
  const upperM = rated.some((r) => r.upperM === null) ? null : Math.max(...rated.map((r) => r.upperM!));
  const covers = (lowerM === null || lowerM <= spot.baseElevationM) && (upperM === null || upperM >= spot.topElevationM);
  return covers ? null : { level: Math.max(...rated.map((r) => r.level!)) as RatedBand['level'], lowerM, upperM };
}

/** A named spot's bulletin for a day as served (#186): when it ends, whether it had when the view was made, its problems. */
export interface ServedBulletin {
  until: string;
  expired: boolean;
  /** Absent from a run before #186. */
  problems?: Problem[];
  /** The band rated when it doesn't cover the spot's heights (#231, `AvalancheReading.rated`); absent otherwise. */
  rated?: RatedBand;
}

/** spot id → local date → its bulletin's end; a spot or day without a bulletin isn't there. */
export type ServedBulletins = Record<string, Record<string, ServedBulletin>>;

/**
 * The bulletins' ends for the spots a view names, checked against `now` (ADR 0012): the Worker serves a run
 * for hours, and most EAWS bulletins end at 17:00 local, between two runs.
 */
export function servedBulletins(table: AvalancheTable | undefined, named: Set<string>, now: number): ServedBulletins {
  const out: ServedBulletins = {};
  for (const id of named) {
    const byDate = Object.entries(table?.[id] ?? {});
    if (byDate.length) {
      out[id] = Object.fromEntries(
        byDate.map(([date, r]) => [date, { until: r.until, expired: Date.parse(r.until) <= now, ...(r.problems && { problems: r.problems }), ...(r.rated && { rated: r.rated }) }]),
      );
    }
  }
  return out;
}

/**
 * "bulletin for Sun 6 Dec, expired" when a score's level comes from a bulletin that has ended by `now` (#186):
 * the view's flag, or with `now`, its end checked again by whoever shows it later (the menu bar). Null for a
 * valid one, and for a score without a level: its note already says to check the bulletin.
 */
export function expiredWords(served: ServedBulletins | undefined, s: Pick<Score, 'spotId' | 'date' | 'avalancheLevel'>, now?: number): string | null {
  return typeof s.avalancheLevel === 'number' && bulletinEnded(served, s, now) ? bulletinWords(s.date, true) : null;
}

/** The words a view links to the bulletins (#231): `bandWords` ends its band with them. */
export const READ_THE_BULLETIN = 'read the bulletin';

/**
 * A bulletin that rates only part of a spot's heights (#231, ADR 0016): "1 above 1300 m, not rated below: read
 * the bulletin", and "; ~ no snow at the base" when our base (`base`, the day's facts) reads under 1 cm, as
 * information only. Null without a `rated` band. Next to the avalanche line, never in place of its marks.
 */
export function bandWords(served: ServedBulletins | undefined, s: Pick<Score, 'spotId' | 'date'>, base?: { depthCm: number }): string | null {
  const r = served?.[s.spotId]?.[s.date]?.rated;
  if (!r) return null;
  const [band, rest] =
    r.lowerM !== null && r.upperM !== null
      ? [`${r.lowerM}–${r.upperM} m`, 'outside it']
      : r.lowerM !== null
        ? [`above ${r.lowerM} m`, 'below']
        : [`below ${r.upperM} m`, 'above'];
  const bare = base !== undefined && base.depthCm < 1 ? '; ~ no snow at the base' : '';
  return `${r.level} ${band}, not rated ${rest}: ${READ_THE_BULLETIN}${bare}`;
}

/**
 * Whether the spot's bulletin for the day has ended (#186): the view's flag, or with `now`, its end checked
 * again. Whatever the level: a bulletin's problems end with it, rated or not (#190 review).
 */
export function bulletinEnded(served: ServedBulletins | undefined, s: Pick<Score, 'spotId' | 'date'>, now?: number): boolean {
  const b = served?.[s.spotId]?.[s.date];
  return !!b && (b.expired || (now !== undefined && Date.parse(b.until) <= now));
}

/** "bulletin for Sun 6 Dec", and ", expired" once it has ended: the one wording for both. */
export const bulletinWords = (date: string, ended: boolean) => `bulletin for ${dayLabel(date)}${ended ? ', expired' : ''}`;

/** Every spot's readings for the dates, from all feeds' bulletins together. */
export function avalancheTable(spots: Spot[], bulletins: Bulletin[], dates: string[], s: ScoringSettings = DEFAULT_SCORING): AvalancheTable {
  const out: AvalancheTable = {};
  for (const spot of spots) {
    for (const date of dates) {
      const r = readingFor(spot, bulletins, date, s);
      if (r) (out[spot.id] ??= {})[date] = r;
    }
  }
  return out;
}
