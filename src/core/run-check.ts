// Is a posted run whole? (#75, ADR 0012) The ingest endpoint stores only a complete shared run: a partial
// one would replace good picks with fewer. Plain TypeScript, no I/O; whether each history row looks like
// gzip is checked by the Worker.

import { ASPECTS, PROBLEM_TYPES } from './avalanche.ts';
import { ROUTE_DIFFICULTIES } from './lift-status.ts';
import { MODES } from './scoring/index.ts';
import { HEIGHTS, STATION_ROLES, STATION_SOURCES } from './stations.ts';
import type { SharedRun } from './store.ts';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const DEPTH_STATES = ['enough', 'thin', 'out'];
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
// Whole groups of 4 only: anything else `atob` refuses when the row is stored.
const isBase64 = (s: string) => s.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(s);
const CONFIDENCES = ['high', 'medium', 'low'];
/** 1–5, null (no bulletin for the spot) or 'unknown' (a bulletin exists, its level isn't available). */
const isAvalancheLevel = (v: unknown) => v === null || v === 'unknown' || (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5);

/**
 * Enough of a score to show it honestly: never without its avalanche level or how sure it is (AGENTS.md).
 * The collector and the Worker deploy separately, so a renamed field is caught here, not served.
 */
function isScore(v: unknown, mode: string, date: string): boolean {
  return (
    isObject(v) &&
    typeof v.spotId === 'string' &&
    v.mode === mode &&
    v.date === date &&
    typeof v.score === 'number' &&
    typeof v.excluded === 'boolean' &&
    isStrings(v.reasons) &&
    'avalancheLevel' in v &&
    isAvalancheLevel(v.avalancheLevel) &&
    CONFIDENCES.includes(v.confidence as string)
  );
}

const isNumbers = (v: unknown) => isObject(v) && Object.values(v).every((x) => typeof x === 'number');
/** spot → date → { cm, byModel }: optional, as runs from before #84 have none. */
const isSnow = (v: unknown) =>
  isObject(v) &&
  Object.values(v).every((byDate) => isObject(byDate) && Object.values(byDate).every((d) => isObject(d) && typeof d.cm === 'number' && isNumbers(d.byModel)));

/** Known model gaps (#98): optional, as runs from before it have none. */
const isCoverage = (v: unknown) =>
  Array.isArray(v) &&
  v.every(
    (c) =>
      isObject(c) &&
      typeof c.spotId === 'string' &&
      typeof c.model === 'string' &&
      (c.kind === 'area' ||
        (c.kind === 'range' && typeof c.from === 'string' && typeof c.to === 'string') ||
        (c.kind === 'variables' && isStrings(c.variables))),
  );

/** Plan ahead's days (#178): spot → date → { cm, hi, chancePct }; optional, runs before it have none. */
const isPlanAheadDays = (v: unknown) =>
  isObject(v) && Object.values(v).every((byDate) => isObject(byDate) && Object.values(byDate).every((d) => isObject(d) && ['cm', 'hi', 'chancePct'].every((k) => typeof d[k] === 'number')));

/** Plan ahead's runs (#196): spot → date → each run's cm; optional, runs before it have none. */
const isPlanAheadRuns = (v: unknown) =>
  isObject(v) && Object.values(v).every((byDate) => isObject(byDate) && Object.values(byDate).every((runs) => Array.isArray(runs) && runs.every((cm) => isCount(cm))));

/** Plan ahead (#144): optional, only the run that read the ensemble has it. */
const isPlanAhead = (v: unknown) =>
  isObject(v) &&
  typeof v.at === 'string' &&
  !Number.isNaN(Date.parse(v.at)) &&
  Array.isArray(v.windows) &&
  v.windows.every(
    (w) =>
      isObject(w) &&
      ['range', 'spotId', 'from', 'until'].every((k) => typeof w[k] === 'string') &&
      ['chancePct', 'lo', 'hi', 'runs'].every((k) => typeof w[k] === 'number'),
  ) &&
  (v.days === undefined || isPlanAheadDays(v.days)) &&
  (v.runs === undefined || isPlanAheadRuns(v.runs));

const isNumberOrNull = (v: unknown) => v === null || typeof v === 'number';
const isSnowFacts = (v: unknown) =>
  isObject(v) &&
  typeof v.freshCm === 'number' &&
  (v.quality === null || typeof v.quality === 'string') &&
  typeof v.surface === 'string' &&
  ['crust', 'newSnowOnCrust', 'rainOnSnow', 'windPacked'].every((k) => typeof v[k] === 'boolean') &&
  // The top's depth and whether it's enough (#241): optional, runs before it have neither.
  (v.depthCm === undefined || isCount(v.depthCm)) &&
  (v.depthState === undefined || DEPTH_STATES.includes(v.depthState as string));
/** The snow at the base (#231): its height, its depth (never below 0) and, on a day with new snow, where it falls down to. */
const isBaseFacts = (v: unknown) =>
  isObject(v) && typeof v.heightM === 'number' && isCount(v.depthCm) && (v.snowFromM === undefined || typeof v.snowFromM === 'number');
/**
 * Each spot's day as numbers (#176): optional, as runs from before it have none. spot → date → facts, snow per side;
 * the base (#231), the sun share and above the clouds (#264) optional too.
 */
const isFacts = (v: unknown) =>
  isObject(v) &&
  Object.values(v).every(
    (byDate) =>
      isObject(byDate) &&
      Object.values(byDate).every(
        (d) =>
          isObject(d) &&
          ['cloudPct', 'sunFrom', 'sunTo', 'windKmh', 'gustKmh', 'tempMinC', 'tempMaxC', 'snowingCm', 'rainMm'].every((k) => k in d && isNumberOrNull(d[k])) &&
          // The sun share and above the clouds (#264): optional, runs before it have neither.
          (d.sunPct === undefined || isNumberOrNull(d.sunPct)) &&
          (d.aboveClouds === undefined || typeof d.aboveClouds === 'boolean') &&
          isObject(d.snow) &&
          Object.values(d.snow).every(isSnowFacts) &&
          (d.base === undefined || isBaseFacts(d.base)),
      ),
  );

const isBound = (v: unknown) => v === null || v === 'treeline' || typeof v === 'number';
/** A bulletin's problem (#186): a kind it knows, aspects among the eight, a height band. */
const isProblem = (v: unknown) =>
  isObject(v) &&
  (PROBLEM_TYPES as readonly unknown[]).includes(v.type) &&
  Array.isArray(v.aspects) &&
  v.aspects.every((a) => (ASPECTS as readonly unknown[]).includes(a)) &&
  isBound(v.lower) &&
  isBound(v.upper);

/** A band rated only on part of the spot's heights (#231): a level 1–5 and its bounds in metres, null where open. */
const isRatedBand = (v: unknown) =>
  isObject(v) && Number.isInteger(v.level) && (v.level as number) >= 1 && (v.level as number) <= 5 && isNumberOrNull(v.lowerM) && isNumberOrNull(v.upperM);
/** The avalanche levels (#185): spot → date → { level, from, until, problems?, rated? }; optional, runs before it have none. */
const isAvalancheTable = (v: unknown) =>
  isObject(v) &&
  Object.values(v).every(
    (byDate) =>
      isObject(byDate) &&
      Object.values(byDate).every(
        (r) =>
          isObject(r) &&
          'level' in r &&
          isAvalancheLevel(r.level) &&
          typeof r.from === 'string' &&
          typeof r.until === 'string' &&
          (r.problems === undefined || (Array.isArray(r.problems) && r.problems.every(isProblem))) &&
          (r.rated === undefined || isRatedBand(r.rated)),
      ),
  );

const isCount = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isPct = (v: unknown) => isCount(v) && (v as number) <= 100;
/** spot → date → a value of one shape. */
const isTable = (v: unknown, cell: (x: Record<string, unknown>) => boolean) =>
  isObject(v) && Object.values(v).every((byDate) => isObject(byDate) && Object.values(byDate).every((x) => isObject(x) && cell(x)));

/** Days 1–3 from the short-range ensembles (#102): per spot and date, the snowier runs' cm and chances; optional. */
const isShortRange = (v: unknown) =>
  isObject(v) &&
  isTable(v.days, (d) => isCount(d.hi) && isPct(d.chancePct) && isCount(d.runs)) &&
  isTable(v.twoDays, (d) => isPct(d.chancePct) && isCount(d.runs));

/** A station's reading as the run carries it (#234): a known source and role, a depth, an instant, and whether it anchors. */
const isStationNote = (v: unknown) =>
  isObject(v) &&
  (STATION_SOURCES as readonly unknown[]).includes(v.source) &&
  (STATION_ROLES as readonly unknown[]).includes(v.role) &&
  typeof v.stationId === 'string' &&
  typeof v.name === 'string' &&
  typeof v.elevM === 'number' &&
  isCount(v.depthCm) &&
  typeof v.at === 'string' &&
  !Number.isNaN(Date.parse(v.at)) &&
  typeof v.anchored === 'boolean' &&
  (v.far === undefined || v.far === true);
/** spot → { top?, base? } (#234): optional, runs before it have none. */
const isStations = (v: unknown) =>
  isObject(v) &&
  Object.values(v).every((byHeight) => isObject(byHeight) && Object.entries(byHeight).every(([h, n]) => (HEIGHTS as readonly string[]).includes(h) && isStationNote(n)));

const isTimeString = (v: unknown) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isOpenCount = (v: unknown) => isObject(v) && isCount(v.open) && isCount(v.total);
const isKm = (v: unknown) => v === null || isCount(v);
/** A resort's open status (#252): a time, open or closed, the counts and each lift and route by name. */
const isLiftStatus = (v: unknown) =>
  isObject(v) &&
  isTimeString(v.at) &&
  (v.reportAt === null || isTimeString(v.reportAt)) &&
  (v.status === 'open' || v.status === 'closed') &&
  (v.credits === undefined || (Array.isArray(v.credits) && v.credits.every((c) => typeof c === 'string'))) &&
  isOpenCount(v.lifts) &&
  isObject(v.lifts) &&
  Array.isArray(v.lifts.list) &&
  v.lifts.list.every((l) => isObject(l) && typeof l.name === 'string' && typeof l.open === 'boolean' && typeof l.top === 'boolean') &&
  isOpenCount(v.routes) &&
  isObject(v.routes) &&
  isKm(v.routes.openKm) &&
  isKm(v.routes.totalKm) &&
  Array.isArray(v.routes.list) &&
  v.routes.list.every(
    (r) =>
      isObject(r) &&
      typeof r.name === 'string' &&
      typeof r.open === 'boolean' &&
      (ROUTE_DIFFICULTIES as readonly unknown[]).includes(r.difficulty) &&
      (r.high === undefined || typeof r.high === 'boolean'),
  );

/** The run, or what's wrong with it: the first problem found, worded for the collector's log. */
export function checkRun(v: unknown): { run: SharedRun } | { problem: string } {
  if (!isObject(v)) return { problem: 'not a run' };
  if (typeof v.runAt !== 'string') return { problem: 'no run time' };
  if (!isObject(v.spotNames) || !Object.values(v.spotNames).every((n) => typeof n === 'string')) return { problem: 'no spot names' };
  if (!isStrings(v.problems)) return { problem: 'no problems list' };
  if (!isObject(v.ranking)) return { problem: 'no ranking' };

  const ranked = new Set<string>();
  for (const mode of MODES) {
    const byDate = v.ranking[mode];
    if (!isObject(byDate) || Object.keys(byDate).length === 0) return { problem: `no days for ${mode}` };
    for (const [date, scores] of Object.entries(byDate)) {
      if (!Array.isArray(scores) || scores.length === 0) return { problem: `no scores for ${mode} on ${date}` };
      if (!scores.every((s) => isScore(s, mode, date))) return { problem: `a broken score for ${mode} on ${date}` };
      for (const s of scores as { spotId: string }[]) ranked.add(s.spotId);
    }
  }

  if (!Array.isArray(v.history)) return { problem: 'no history' };
  const rows = new Set<string>();
  for (const row of v.history as unknown[]) {
    if (!isObject(row) || typeof row.spotId !== 'string' || typeof row.gz !== 'string' || !isBase64(row.gz)) return { problem: 'a broken history row' };
    if (rows.has(row.spotId)) return { problem: `two history rows for ${row.spotId}` };
    rows.add(row.spotId);
  }
  const missing = [...ranked].filter((id) => !rows.has(id));
  if (missing.length) return { problem: `no history row for ${missing.join(', ')}` };
  if (v.snow !== undefined && !isSnow(v.snow)) return { problem: 'a broken snowfall summary' };
  if (v.coverage !== undefined && !isCoverage(v.coverage)) return { problem: 'a broken model coverage list' };
  if (v.planAhead !== undefined && !isPlanAhead(v.planAhead)) return { problem: 'a broken plan ahead' };
  if (v.facts !== undefined && !isFacts(v.facts)) return { problem: 'a broken day facts table' };
  if (v.avalanche !== undefined && !isAvalancheTable(v.avalanche)) return { problem: 'a broken avalanche table' };
  if (v.shortRange !== undefined && !isShortRange(v.shortRange)) return { problem: 'a broken short-range summary' };
  if (v.stations !== undefined && !isStations(v.stations)) return { problem: 'a broken station readings table' };
  if (v.liftStatus !== undefined && !(isObject(v.liftStatus) && Object.values(v.liftStatus).every(isLiftStatus))) return { problem: 'a broken lift status table' };
  return { run: v as unknown as SharedRun };
}
