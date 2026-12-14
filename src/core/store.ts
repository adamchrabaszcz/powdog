// Storage (#62, ADR 0010, 0012): one interface for writing and reading the shared runs, so the ingest
// endpoint and any future cron share one write path. Plain TypeScript, no I/O; adapters live outside core.

import type { AvalancheTable } from './avalanche.ts';
import type { Coverage } from './coverage.ts';
import type { DayFactsTable } from './day-facts.ts';
import type { LiftStatusTable } from './lift-status.ts';
import type { PlanAhead } from './plan-ahead.ts';
import type { Ranking } from './scoring/index.ts';
import type { ShortRange } from './short-range.ts';
import type { SnowSummary } from './snowfall.ts';
import type { StationNotes } from './stations.ts';

/** One lean forecast row for a spot (ADR 0005), gzip-compressed JSON in base64, built by the collector. */
export interface HistoryRow {
  spotId: string;
  gz: string;
}

/** What the collector sends after each run (ADR 0012): the shared results, nothing personal. */
export interface SharedRun {
  /** When the run happened, ISO with a zone; stored as `toISOString()`. A run is stored only if this is later than every stored run. */
  runAt: string;
  ranking: Ranking;
  spotNames: Record<string, string>;
  problems: string[];
  history: HistoryRow[];
  /** New snow per spot and day (#84), for the snowfall heads-up. Optional: runs from before it have none. */
  snow?: SnowSummary;
  /** Known model gaps, apart from `problems` (#98). Optional: runs from before it have none. */
  coverage?: Coverage[];
  /** Plan ahead (#144): only the run that read the ensemble has it; the store keeps the last one for the others. */
  planAhead?: PlanAhead;
  /** Each spot's day as numbers (#176), for the phone page's icons. Optional: runs from before it have none. */
  facts?: DayFactsTable;
  /** The avalanche levels read from the bulletins, with their validity (#185). Optional: runs from before it have none. */
  avalanche?: AvalancheTable;
  /** Days 1–3 from the short-range ensembles (#102): chances and the snowier runs' cm. Optional: runs before it, or a failed read, have none. */
  shortRange?: ShortRange;
  /**
   * The stations' usable readings per spot and height (#234, ADR 0017), each saying whether it anchors our
   * snowpack. Optional: runs before it, and runs without a usable reading, have none.
   */
  stations?: StationNotes;
  /**
   * Each mapped resort's open status (#252, ADR 0018), from LiftRadar, at most `openStatus.maxAgeHours` old at the
   * run. Optional: runs before it, and runs where LiftRadar couldn't be read, have none.
   */
  liftStatus?: LiftStatusTable;
}

/** What the Worker serves: the latest run without its history rows, which only go to D1. */
export type LatestRun = Omit<SharedRun, 'history'>;

/** `'not-newer'`: the run is a replay, a duplicate or older than the latest; nothing was written. */
export type StoreResult = 'stored' | 'not-newer';

export interface Store {
  store(run: SharedRun): Promise<StoreResult>;
  latest(): Promise<LatestRun | null>;
}

export const withoutHistory = ({ history: _, ...rest }: SharedRun): LatestRun => rest;

/**
 * The run as stored for reading: a run without plan ahead keeps the previous one's (#144), as only one run
 * a day reads the ensemble. How old it may be is for whoever shows it (`latestView`).
 */
export const withCarriedPlanAhead = (run: LatestRun, previous: LatestRun | null): LatestRun =>
  run.planAhead || !previous?.planAhead ? run : { ...run, planAhead: previous.planAhead };

/** How far ahead of the clock a run time may be: the same window the ingest signature allows (ADR 0012). */
export const RUN_AHEAD_LIMIT_MS = 10 * 60_000;

const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * The run's time in one form (`toISOString()`), so stored runs compare correctly as text. Throws on
 * anything that isn't an ISO time with a zone, and on a time ahead of the clock: stored once, it would
 * block every real run after it and keep an old run looking current.
 */
export function runTime(runAt: string, now: number): string {
  const ms = ISO_WITH_ZONE.test(runAt) ? Date.parse(runAt) : NaN;
  if (Number.isNaN(ms)) throw new RangeError(`Run time is not an ISO time with a zone: ${runAt}`);
  if (ms > now + RUN_AHEAD_LIMIT_MS) throw new RangeError(`Run time is ahead of the clock: ${runAt}`);
  return new Date(ms).toISOString();
}

/** A store in memory with the same rules as the real one, for tests of anything that takes a `Store`. */
export function memoryStore(now = () => Date.now()): Store & { history: Map<string, HistoryRow[]> } {
  const history = new Map<string, HistoryRow[]>();
  let latest: LatestRun | null = null;
  return {
    history,
    async store(run) {
      const runAt = runTime(run.runAt, now());
      if (latest && runAt <= latest.runAt) return 'not-newer';
      history.set(runAt, run.history);
      latest = withCarriedPlanAhead(withoutHistory({ ...run, runAt }), latest);
      return 'stored';
    },
    async latest() {
      return latest;
    },
  };
}
