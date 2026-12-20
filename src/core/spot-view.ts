// One spot's page (#230): the latest shared run made personal for one user, as served for the phone page's
// list of all spots: that spot's score in every mode on each scored day, excluded ones too. Plain TypeScript, no I/O.

import type { HomeBase } from './drive.ts';
import { DEFAULT_SCORING, MODES, type Score, type ScoringSettings, betterSide } from './scoring/index.ts';
import { type LatestView, type SpotTables, TOP_PICKS, latestView, namedTables, personalRanking } from './serve.ts';
import type { Spot } from './spots.ts';
import type { LatestRun } from './store.ts';

/**
 * One scored day of the spot: its score per mode that has one that day, best first (`betterSide`, the ranking's
 * order): the modes it isn't out of by score, then those it's out of by the score they could have had, none last;
 * ties in `MODES` order. Excluded ones kept.
 */
export interface SpotDayScores {
  date: string;
  scores: Score[];
}

/**
 * One spot's view: which spot, its days, the run's age, the tables its cards draw for that spot only, all spot
 * names (a Snow card pins the range's other spots) and its range's Snow card data as `latestView` serves it.
 */
export type SpotView = SpotTables &
  Pick<LatestView, 'runAt' | 'ageHours' | 'outOfDate' | 'homeBase' | 'spotNames'> &
  Required<Pick<LatestView, 'snow' | 'planAhead' | 'forecastDays' | 'shortRange' | 'storms'>> & {
    /** The spot, with the sides it's ridden on: a page names the side its chips are for where there are several. */
    spot: Pick<Spot, 'id' | 'name' | 'range' | 'exposure'>;
    /** Every date the run scored the spot in any mode, in date order. Empty for a spot the run didn't score. */
    days: SpotDayScores[];
  };

/**
 * One spot's view (#230): its scores from the user's personal ranking (`personalRanking`, the drive applied as in
 * `latestView`), every mode and date the run has, excluded ones kept with the score they could have had; a mode
 * with no score that day is left out of it. The run's age and the Snow card data come from `latestView` itself, so
 * the page says what Snow says.
 */
export function spotView(
  run: LatestRun,
  spot: Pick<Spot, 'id' | 'name' | 'range' | 'exposure'>,
  opts: { now: number; home: HomeBase | null; spots: Spot[] },
  s: ScoringSettings = DEFAULT_SCORING,
): SpotView {
  const { drive, ranked } = personalRanking(run, opts.home, opts.spots, s);
  const dates = [...new Set(MODES.flatMap((m) => Object.keys(ranked[m] ?? {})))].sort();
  const days = dates.flatMap((date): SpotDayScores[] => {
    // A stable sort: ties keep MODES order.
    const scores = MODES.flatMap((m) => ranked[m]?.[date]?.filter((x) => x.spotId === spot.id) ?? []).sort(betterSide);
    return scores.length ? [{ date, scores }] : [];
  });
  const latest = latestView(run, { ...opts, top: TOP_PICKS }, s);
  return {
    spot: { id: spot.id, name: spot.name, range: spot.range, exposure: spot.exposure },
    days,
    runAt: latest.runAt,
    ageHours: latest.ageHours,
    outOfDate: latest.outOfDate,
    homeBase: latest.homeBase,
    spotNames: latest.spotNames,
    ...namedTables(run, new Set([spot.id]), drive, opts.now),
    // latestView always sets these; the defaults only satisfy their optional types.
    snow: latest.snow ?? [],
    planAhead: latest.planAhead ?? null,
    forecastDays: latest.forecastDays ?? {},
    shortRange: latest.shortRange ?? { days: {}, twoDays: {} },
    storms: latest.storms ?? {},
  };
}
