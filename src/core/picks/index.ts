// The local picks pipeline (#36): data in, ranked picks out. The command in src/cli/ does the fetch.

import { type AvalancheTable, bulletinNotOutYet } from '../avalanche.ts';
import type { Coverage } from '../coverage.ts';
import { dayFacts } from '../day-facts.ts';
import { type HomeBase, driveTable } from '../drive.ts';
import { localDate } from '../labels.ts';
import { type LiftStatusTable, currentStatuses } from '../lift-status.ts';
import { personalise } from '../personal.ts';
import type { EnsembleSeries, SpotSeries } from '../open-meteo.ts';
import { snowWindows } from '../plan-ahead.ts';
import { DEFAULT_SCORING, MODES, type Ranking, type ScoringSettings, localise, rank } from '../scoring/index.ts';
import type { ShortRangeRuns } from '../short-range.ts';
import type { Spot } from '../spots.ts';
import type { StationNotes, StationPicks } from '../stations.ts';
import type { SplitLoop } from '../tours-builds.ts';
import { forecastDates, snowWaterFallbacks, spotDays } from './days.ts';
import type { PicksReport } from './report.ts';

export {
  PICKS_DEPTH_MODELS,
  PICKS_MODELS,
  PICKS_PAST_DAYS,
  PICKS_VARIABLES,
  avalancheFor,
  basePointQuery,
  firstScoredDate,
  forecastDates,
  hourOf,
  hoursSinceSnowfall,
  liftedDepth,
  modelDepthsCm,
  trustedDepthCm,
  trustedDepthsCm,
  picksDepthQuery,
  picksQuery,
  snowWaterFallbacks,
  sideAnchorCm,
  spotDays,
  stationAnchor,
  weatherHours,
  withOurSplit,
  withSnowWater,
  withoutIgnoredDepths,
} from './days.ts';
export { withBaseTemperatures } from './base.ts';
export { formatPicks, nearMisses, nearbyPicks } from './report.ts';
export type { PicksReport } from './report.ts';

/**
 * Scores every spot with data for each of the next `days` dates, ranked per mode: the shared run, then
 * the personal step for the one local user when a home base is given (#61).
 */
export function picks(
  spots: Spot[],
  series: SpotSeries[],
  opts: {
    now: string;
    days: number;
    top: number;
    /** The first local date to score (YYYY-MM-DD); absent: today, as `npm run picks` uses it. */
    from?: string;
    problems: string[];
    coverage?: Coverage[];
    home?: HomeBase | null;
    /** The ensemble for plan ahead (#142); null when it couldn't be read; absent: not asked for. */
    ensembles?: EnsembleSeries[] | null;
    /** The avalanche levels read from the bulletins (#185); absent: none read, every region 'unknown'. */
    avalanche?: AvalancheTable;
    /** The short-range ensembles' runs per spot (#102), for confidence; absent: none read, the models' spread alone. */
    shortRange?: ShortRangeRuns;
    /** The stations' usable readings per spot and height (#234, `pickReadings`); absent: none read, model-only. */
    stations?: StationPicks;
    /** Each mapped resort's open status (#252, `liftStatus`); absent: none read, as before. One too old is left out here. */
    liftStatus?: LiftStatusTable;
    /** Each spot's modelled split loops (#340, `splitTours` of config/tours-builds.json); absent: none, scored as before. */
    tours?: Record<string, SplitLoop[]>;
  },
  s: ScoringSettings = DEFAULT_SCORING,
): PicksReport {
  const byId = new Map(series.map((x) => [x.id, x]));
  const withData = spots.filter((spot) => byId.has(spot.id));
  const first = series[0];
  const dates = first ? forecastDates(localise(first.times, s), opts.now, opts.days, s, opts.from) : [];
  const levels = (id: string) => (opts.avalanche?.[id] ? Object.fromEntries(Object.entries(opts.avalanche[id]).map(([d, r]) => [d, r.level])) : undefined);
  const runs = (id: string) => (opts.shortRange?.[id] ? { runs: opts.shortRange[id], now: Date.parse(opts.now) } : undefined);
  // With bulletins read, a spot's day past the ones out yet is later, not less certain (#206).
  const today = localDate(Date.parse(opts.now), s.daytime.timeZone);
  const notOutYet = (spot: Spot) => (opts.avalanche && spot.avalanche ? dates.filter((d) => bulletinNotOutYet(opts.avalanche?.[spot.id], d, today)) : []);
  // A bulletin that's out and gives no level for any band reaching the spot (#222, `noLevel` on the reading):
  // `levels` alone can't tell it from no reading at all, nor from a partly rated one (#188), which stays
  // not available. Never a not-out-yet day, which has no reading; a run's readings from before it lack the flag.
  const noLevel = (spot: Spot) => (opts.avalanche && spot.avalanche ? dates.filter((d) => opts.avalanche?.[spot.id]?.[d]?.noLevel === true) : []);
  const spotNames = Object.fromEntries(spots.map((spot) => [spot.id, spot.name]));
  // What's open (#252): never a status over `openStatus.maxAgeHours` old as current; each left out is a problem line.
  const open = currentStatuses(opts.liftStatus, Date.parse(opts.now), spotNames, s);
  const days = withData.flatMap((spot) =>
    spotDays(
      spot,
      byId.get(spot.id)!,
      dates,
      s,
      levels(spot.id),
      runs(spot.id),
      notOutYet(spot),
      noLevel(spot),
      opts.stations?.[spot.id],
      open.table[spot.id],
      opts.tours && Object.hasOwn(opts.tours, spot.id) ? opts.tours[spot.id] : undefined,
    ),
  );
  // How each reading was used (#234): the same on every day of a spot, so the first day's.
  const stations: StationNotes = {};
  for (const d of days) if (d.stations && !stations[d.spot.id]) stations[d.spot.id] = d.stations;

  const shared = Object.fromEntries(
    MODES.map((mode) => [mode, Object.fromEntries(dates.map((date) => [date, rank(days.filter((d) => d.date === date), mode, s)]))]),
  ) as Ranking;
  const home = opts.home ?? null;
  const drive = home ? driveTable(home, spots, s) : null;
  const ranked = drive ? personalise(shared, { driveHours: drive }, s) : shared;

  const missing = spots.filter((spot) => !byId.has(spot.id)).map((spot) => `${spot.id}: no forecast data`);
  const derived = series.flatMap(snowWaterFallbacks);
  return {
    generatedAt: opts.now,
    spotNames,
    ranked,
    problems: [...opts.problems, ...open.problems, ...derived, ...missing],
    coverage: opts.coverage ?? [],
    top: opts.top,
    homeBase: home !== null,
    facts: dayFacts(days, s),
    ...(Object.keys(stations).length > 0 && { stations }),
    ...(Object.keys(open.table).length > 0 && { liftStatus: open.table }),
    ...(drive && { nearby: { driveHours: drive, maxDriveHours: s.nearby.maxDriveHours } }),
    ...(opts.ensembles === undefined
      ? {}
      : { planAhead: opts.ensembles && snowWindows(opts.ensembles, Object.fromEntries(spots.map((spot) => [spot.id, spot.range])), Date.parse(opts.now), s) }),
  };
}
