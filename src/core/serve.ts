// What the Worker serves (#64): the latest shared run made personal for one user, as ready-made picks,
// so the menu bar and the dashboard only show them. Plain TypeScript, no I/O.

import { type ServedBulletins, servedBulletins } from './avalanche.ts';
import type { Coverage } from './coverage.ts';
import { type DayFactsTable, factsFor } from './day-facts.ts';
import { type HomeBase, driveTable } from './drive.ts';
import { type FavouriteSpot, favouriteSpots } from './favourites.ts';
import { localDate } from './labels.ts';
import { type LiftStatusTable, statusesFor } from './lift-status.ts';
import type { PlanAhead } from './plan-ahead.ts';
import type { ShortRange } from './short-range.ts';
import { personalise } from './personal.ts';
import { nearMisses, nearbyPicks } from './picks/report.ts';
import { DEFAULT_SCORING, MODES, type Mode, type Ranking, type Score, type ScoringSettings } from './scoring/index.ts';
import { type Snowfall, upcomingSnowfalls } from './snow-alerts.ts';
import type { Spot } from './spots.ts';
import { type StationNotes, notesFor } from './stations.ts';
import type { LatestRun } from './store.ts';
import { type Storm, daySpots, snowRanges, storms } from './storms.ts';

/** A run older than this is out of date (ADR 0012): shown with its age, and no pick is the best. */
export const OUT_OF_DATE_HOURS = 8;

/** Top spots per mode and day, wherever picks are shown or alerted: as the local command. */
export const TOP_PICKS = 3;

/** One mode on one day: the top spots, then the closest that dropped out to fill a short list (#54). */
export interface DayPicks {
  date: string;
  picks: Score[];
  nearMisses: Score[];
  /**
   * Nearby (#248): when a top pick is a long drive away, the best spots within `nearby.maxDriveHours` of the
   * home base that aren't top picks and aren't out (`nearbyPicks`). Absent when there are none, without a
   * home base, and from a Worker before it.
   */
  nearby?: Score[];
  /** The spot to go to; null when nothing is worth going for, or when the run is out of date. */
  best: string | null;
}

export interface LatestView {
  runAt: string;
  /** How old the run is, hours, one decimal. */
  ageHours: number;
  /** Over `OUT_OF_DATE_HOURS`: the picks are the last known ones, never shown as current. */
  outOfDate: boolean;
  spotNames: Record<string, string>;
  problems: string[];
  /** Known model gaps, apart from `problems` (#98). Absent from a Worker deployed before it. */
  coverage?: Coverage[];
  /**
   * The big snowfalls coming, one per range, the snowiest first (#97): the same ones the heads-up tells
   * about. None from an out-of-date run. Absent from a Worker deployed before it.
   */
  snow?: Snowfall[];
  /**
   * Plan ahead (#144): the ensemble's snow windows 4–14 days out and when it was read, kept until
   * `planAhead.maxAgeHours`, then left out; windows already over are dropped. Absent from a Worker before it.
   */
  planAhead?: PlanAhead | null;
  /** Whether the user has a home base, so the drive counts (split, dog and Piste). */
  homeBase: boolean;
  modes: Record<Mode, DayPicks[]>;
  /**
   * Each named spot's day as numbers (#176), for the phone page's icons: only the spots in `modes` (picks,
   * near misses and nearby, #248). Empty from a run before it; absent from a Worker before it.
   */
  facts?: DayFactsTable;
  /** The user's drive per spot in `facts`, hours (#176); absent without a home base. Personal, as the view is. */
  driveHours?: Record<string, number>;
  /**
   * The forecast's new snow per day (#178), for the phone page's strip: the spots of `snow` and of plan
   * ahead's windows, from today; the cm the snowfall heads-up counts and the models' low and high. None
   * from an out-of-date run, as `snow`. Absent from a Worker before it.
   */
  forecastDays?: Record<string, Record<string, { cm: number; lo: number | null; hi: number | null }>>;
  /**
   * The named spots' bulletins per day (#186): when each ends and whether it had when served, so a level is
   * never shown as current past its bulletin (`expiredWords`). Empty from a run before #185; absent from a Worker before it.
   */
  avalanche?: ServedBulletins;
  /**
   * Days 1–3 from the short-range ensembles (#102) for the spots of `snow` and plan ahead's windows, from
   * today: per day the snowier runs' cm and the chance of `planAhead.dayMinCm`; per two days the chance of
   * the heads-up's `snowAlerts.minCm48h`. None from an out-of-date run, as `snow`. Absent from a Worker before it.
   */
  shortRange?: ShortRange;
  /**
   * Each Snow card's storms (#196), per range, from today over the strip's days: built here from the run's
   * snow and plan ahead's days and runs (the runs themselves stay out of the view). A range without one is
   * left out. Absent from a Worker before it.
   */
  storms?: Record<string, Storm[]>;
  /**
   * The named spots' station readings (#234, ADR 0017), per height, each with its source and date and whether
   * it anchors our snowpack: only the spots in `modes`, as `facts`. Empty from a run before it; absent from a Worker before it.
   */
  stations?: StationNotes;
  /**
   * The named spots' open status (#252, ADR 0018), each applying on its own date and carried after it (`statusOn`):
   * only the spots in `modes`, as `facts`. Empty from a run before it; absent from a Worker before it.
   */
  liftStatus?: LiftStatusTable;
  /**
   * The user's favourite spots (#268) that are in the catalogue, each with its best mode's score per day from today
   * (`favouriteSpots`), best upcoming first; their facts, bulletins, stations, open status and drive are in the
   * tables above. Absent when the user has none, and from a Worker before it.
   */
  favourites?: FavouriteSpot[];
}

/** Plan ahead while it's young enough to plan with; null when there's none or it's too old. */
function freshPlanAhead(p: PlanAhead | undefined, now: number, s: ScoringSettings): PlanAhead | null {
  if (!p || now - Date.parse(p.at) > s.planAhead.maxAgeHours * 3_600_000) return null;
  const today = localDate(now, s.daytime.timeZone);
  return { ...p, windows: p.windows.filter((w) => w.until >= today) };
}

const withoutRuns = ({ runs: _, ...rest }: PlanAhead): PlanAhead => rest;

/**
 * Each Snow card's storms (#196): per range, over the strip's days from today, from the same spots its strip
 * draws (`daySpots`); the forecast's days only from a run that isn't out of date, as `forecastDays`.
 */
function rangeStorms(run: LatestRun, snow: Snowfall[], fresh: PlanAhead | null, outOfDate: boolean, today: string, s: ScoringSettings): Record<string, Storm[]> {
  const until = new Date(Date.parse(`${today}T12:00:00Z`) + (s.planAhead.days - 1) * 86_400_000).toISOString().slice(0, 10);
  return Object.fromEntries(
    snowRanges(snow, fresh?.windows).flatMap((r) => {
      const spots = daySpots(r);
      const found = storms(
        {
          forecast: outOfDate || !spots.forecast ? undefined : run.snow?.[spots.forecast],
          plan: fresh && spots.plan ? { days: fresh.days?.[spots.plan], runs: fresh.runs?.[spots.plan] } : undefined,
          spots,
          from: today,
          until,
        },
        s,
      );
      return found.length ? [[r.range, found]] : [];
    }),
  );
}

/** A table spot → date → value kept to the spots named and the dates from `from`. */
function kept<T>(table: Record<string, Record<string, T>> | undefined, named: Set<string>, from: string): Record<string, Record<string, T>> {
  const out: Record<string, Record<string, T>> = {};
  for (const id of named) {
    const byDate = Object.entries(table?.[id] ?? {}).filter(([date]) => date >= from);
    if (byDate.length) out[id] = Object.fromEntries(byDate);
  }
  return out;
}

/**
 * One user's ranking: the shared scores with their drive from their home base applied (`personalise`), and that
 * drive per spot; without a home base the shared ranking as it is, and no drive.
 */
export function personalRanking(
  run: Pick<LatestRun, 'ranking'>,
  home: HomeBase | null,
  spots: Spot[],
  s: ScoringSettings = DEFAULT_SCORING,
): { drive: Record<string, number> | null; ranked: Ranking } {
  const drive = home ? driveTable(home, spots, s) : null;
  return { drive, ranked: drive ? personalise(run.ranking, { driveHours: drive }, s) : run.ranking };
}

/** The tables a card draws for a set of named spots, nothing more: their facts, bulletins, stations, open status, and the drive to those with facts. */
export type SpotTables = Required<Pick<LatestView, 'facts' | 'avalanche' | 'stations' | 'liftStatus'>> & Pick<LatestView, 'driveHours'>;

/**
 * The run's per-spot tables kept to the spots named (#176, #186, #234, #252): what a card can draw for them, so
 * a view passes a user only the spots it names; the user's drive to those with facts.
 */
export function namedTables(run: LatestRun, named: Set<string>, drive: Record<string, number> | null, now: number): SpotTables {
  const facts = factsFor(run.facts, named);
  return {
    facts,
    avalanche: servedBulletins(run.avalanche, named, now),
    stations: notesFor(run.stations, named),
    liftStatus: statusesFor(run.liftStatus, named),
    ...(drive && { driveHours: Object.fromEntries(Object.keys(facts).flatMap((id) => (drive[id] === undefined ? [] : [[id, drive[id]]]))) }),
  };
}

export function latestView(
  run: LatestRun,
  opts: { now: number; home: HomeBase | null; spots: Spot[]; top: number; favourites?: readonly string[] },
  s: ScoringSettings = DEFAULT_SCORING,
): LatestView {
  const ageMs = opts.now - Date.parse(run.runAt);
  const ageHours = Math.round(ageMs / 360_000) / 10;
  // On the exact age: 8 h 2 min is out of date though it shows as 8.0.
  const outOfDate = ageMs > OUT_OF_DATE_HOURS * 3_600_000;
  const { drive, ranked } = personalRanking(run, opts.home, opts.spots, s);
  const modes = Object.fromEntries(
    MODES.map((mode) => [
      mode,
      Object.entries(ranked[mode] ?? {}).map(([date, scores]): DayPicks => {
        const picks = scores.filter((x) => !x.excluded).slice(0, opts.top);
        const nearby = nearbyPicks(scores, picks, drive, s.nearby.maxDriveHours, opts.top);
        return {
          date,
          picks,
          nearMisses: nearMisses(scores, opts.top - picks.length),
          ...(nearby.length > 0 && { nearby }),
          best: outOfDate ? null : (picks[0]?.spotId ?? null),
        };
      }),
    ]),
  ) as Record<Mode, DayPicks[]>;
  const today = localDate(opts.now, s.daytime.timeZone);
  // The user's favourites (#268), catalogue spots only, from today.
  const favourites = favouriteSpots(ranked, opts.favourites ?? [], opts.spots, today);
  // The facts and the drive of the spots this view names (#176), nearby ones (#248) and favourites (#268) too: what a
  // card can draw, nothing more; their bulletins and stations as well, so a nearby row opens with its safety notes.
  const named = new Set([
    ...MODES.flatMap((m) => modes[m].flatMap((d) => [...d.picks, ...d.nearMisses, ...(d.nearby ?? [])].map((x) => x.spotId))),
    ...favourites.map((f) => f.spotId),
  ]);
  const tables = namedTables(run, named, drive, opts.now);
  // Snow per day (#178) for the spots the Snow cards name: each snowfall's, each plan-ahead window's.
  const snow = outOfDate ? [] : upcomingSnowfalls(run.snow ?? {}, Object.fromEntries(opts.spots.map((x) => [x.id, x.range])), opts.now, s);
  const fresh = freshPlanAhead(run.planAhead, opts.now, s);
  const snowSpots = new Set([...snow.map((f) => f.spotId), ...(fresh?.windows ?? []).map((w) => w.spotId)]);
  // The runs per day only feed the storms below: the view stays lean (#196).
  const lean = fresh && withoutRuns(fresh);
  const planAhead = lean && lean.days ? { ...lean, days: kept(lean.days, snowSpots, today) } : lean;
  const forecastDays = outOfDate
    ? {}
    : kept(
        Object.fromEntries(
          Object.entries(run.snow ?? {}).map(([id, byDate]) => [
            id,
            Object.fromEntries(
              Object.entries(byDate).map(([date, d]) => {
                const models = Object.values(d.byModel).filter((x): x is number => typeof x === 'number');
                return [date, { cm: Math.round(d.cm), lo: models.length > 1 ? Math.round(Math.min(...models)) : null, hi: models.length > 1 ? Math.round(Math.max(...models)) : null }];
              }),
            ),
          ]),
        ),
        snowSpots,
        today,
      );
  return {
    runAt: run.runAt,
    ageHours,
    outOfDate,
    spotNames: run.spotNames,
    problems: run.problems,
    coverage: run.coverage ?? [],
    snow,
    planAhead,
    homeBase: opts.home !== null,
    modes,
    facts: tables.facts,
    forecastDays,
    avalanche: tables.avalanche,
    stations: tables.stations,
    liftStatus: tables.liftStatus,
    shortRange: outOfDate ? { days: {}, twoDays: {} } : { days: kept(run.shortRange?.days, snowSpots, today), twoDays: kept(run.shortRange?.twoDays, snowSpots, today) },
    storms: rangeStorms(run, snow, fresh, outOfDate, today, s),
    ...(tables.driveHours && { driveHours: tables.driveHours }),
    ...(favourites.length > 0 && { favourites }),
  };
}
