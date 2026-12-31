// The collector (#76, ADR 0012): fetch the forecasts, score every spot, mode and date with the core, and
// send the shared run, signed, to the Worker. Web-standard APIs only (fetch, CompressionStream, Web
// Crypto), no Node: on Workers Paid the Worker's scheduled() could call these as they are.

import { type AvalancheTable, avalancheTable, bulletinUrl, feedsOf, parseBulletins } from '../core/avalanche.ts';
import { ensembleDue } from '../core/collect-schedule.ts';
import { localDate } from '../core/labels.ts';
import {
  type LiftStatusTable,
  liftStatus,
  liftradarDetailsUrl,
  liftradarIndexUrl,
  liftradarResortUrl,
  mappedSpots,
  parseDetails,
  parseIndex,
  parseResort,
} from '../core/lift-status.ts';
import { historyRow } from '../core/history.ts';
import { MODEL_LABELS, type Parsed, type SpotSeries, ensembleUrl, forecastUrl, mergeSeries, parseEnsemble, parseForecast } from '../core/open-meteo.ts';
import { basePointQuery, firstScoredDate, forecastDates, picks, picksDepthQuery, picksQuery, withBaseTemperatures } from '../core/picks/index.ts';
import { type PlanAhead, planAheadQuery, snowDays, snowRuns, snowWindows } from '../core/plan-ahead.ts';
import { DEFAULT_SCORING, localise } from '../core/scoring/index.ts';
import { type ShortRangeRuns, pooledRuns, shortRangeQueries, shortRangeSummary } from '../core/short-range.ts';
import { type SnowSummary, daySnow, snowSoFarTodayCm } from '../core/snowfall.ts';
import type { Spot } from '../core/spots.ts';
import {
  type MeasuredByStation,
  type Station,
  type StationCatalogue,
  type StationPicks,
  chmiUrls,
  geosphereUrl,
  ogimetUrl,
  parseChmiDaily,
  parseGeosphere,
  parseSynop,
  pickReadings,
  synopBlocks,
} from '../core/stations.ts';
import type { SharedRun } from '../core/store.ts';
import { type SplitLoop, type ToursBuilds, splitTours } from '../core/tours-builds.ts';
import stationsJson from '../../config/stations.json' with { type: 'json' };
import toursBuildsJson from '../../config/tours-builds.json' with { type: 'json' };
import { SIGNATURE_HEADER, TIMESTAMP_HEADER } from '../worker/ingest.ts';
import { signature } from '../worker/sign.ts';

/** A request that brought nothing: one problem line, so the run says what it went without. */
const failed = (why: string): Parsed<SpotSeries> => ({ series: [], problems: [`Open-Meteo snow depth request (KNMI) failed: ${why}`], coverage: [] });
/** The base points' request that brought nothing (#236): the bottom takes the top's temperature moved down. */
const baseFailed = (why: string): Parsed<SpotSeries> => ({
  series: [],
  problems: [`Open-Meteo base temperature request failed: ${why}; the bottom's temperature is the top's moved down`],
  coverage: [],
});

/** The snow stations (#234): config/stations.json, checked against its schema and the spots in stations.test.ts. */
const STATIONS = (stationsJson as StationCatalogue).stations;

/** Each spot's modelled split loops (#340): the live tours builds' summaries in config/tours-builds.json, no R2 read. */
const TOURS = splitTours(toursBuildsJson as ToursBuilds);

/** Today and the next two days, as `npm run picks`. */
export const COLLECT_DAYS = 3;

/** Tries per Open-Meteo request, and the wait between them (#118): one network hiccup shouldn't lose a run. */
export const OPEN_METEO_TRIES = 3;
export const OPEN_METEO_RETRY_MS = 30_000;

/** How a run waits and logs between tries; tests pass their own, so they never really wait. */
export interface RetryOptions {
  wait?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
  /** Whose requests, at the start of each log line: Open-Meteo unless said (#188 review: the bulletins too). */
  label?: string;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Worth another try: the server's fault or too many requests. Any other 4xx won't get better. */
const retryable = (status: number) => status >= 500 || status === 429;

/**
 * `fetchFn` with up to `OPEN_METEO_TRIES` tries, `OPEN_METEO_RETRY_MS` apart, when the connection fails
 * or the answer is retryable (#118). Each failed try is logged. The last try's answer is returned as it
 * is, and its error thrown, so the caller fails as it did without retries.
 */
export function retrying(fetchFn: typeof fetch, { wait = sleep, log = console.warn, label = 'Open-Meteo' }: RetryOptions = {}): typeof fetch {
  return (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    for (let attempt = 1; ; attempt++) {
      const last = attempt === OPEN_METEO_TRIES;
      try {
        const res = await fetchFn(input, init);
        if (last || !retryable(res.status)) return res;
        log(`${label}: HTTP ${res.status} ${res.statusText}, try ${attempt} of ${OPEN_METEO_TRIES}; again in ${OPEN_METEO_RETRY_MS / 1000} s`);
      } catch (e) {
        if (last) throw e;
        const cause = e instanceof Error && e.cause instanceof Error ? `: ${e.cause.message}` : '';
        log(`${label}: ${e instanceof Error ? e.message : String(e)}${cause}, try ${attempt} of ${OPEN_METEO_TRIES}; again in ${OPEN_METEO_RETRY_MS / 1000} s`);
      }
      await wait(OPEN_METEO_RETRY_MS);
    }
  }) as typeof fetch;
}

async function gzipBase64(value: unknown): Promise<string> {
  const stream = new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/**
 * One run: the shared scores (no personal data: no home base, so no drive limit) and a lean history
 * row per spot with data. Throws when the forecast can't be fetched or no spot has data, so nothing
 * is sent and the latest good run stays. Both Open-Meteo requests are tried again on a passing fault (#118).
 * Plan ahead's ensemble is read at its hour (`ensembleDue`), or whenever `ensemble` asks (#180: a run
 * started by hand).
 */
export async function collect(
  fetchFn: typeof fetch,
  now: Date,
  spots: Spot[],
  retry: RetryOptions = {},
  /**
   * `stations`: the snow stations to read (#234); absent: config/stations.json's for these spots. `tours`: each
   * spot's modelled split loops (#340); absent: config/tours-builds.json's.
   */
  opts: { ensemble?: boolean; stations?: Station[]; tours?: Record<string, SplitLoop[]> } = {},
): Promise<SharedRun> {
  const openMeteo = retrying(fetchFn, retry);
  // One day more than scored: Open-Meteo counts its days in UTC, so the evening run (22:17 UTC) would
  // otherwise miss the last local day, and the snowfall heads-up (#84) needs the lead time.
  const query = picksQuery(spots, COLLECT_DAYS + 1);
  const res = await openMeteo(forecastUrl(query));
  if (!res.ok) throw new Error(`Open-Meteo: HTTP ${res.status} ${res.statusText}`);
  const runAt = now.toISOString();
  const main = parseForecast(await res.json(), query, { now: runAt });
  // KNMI's snow depth comes on its own (#119). It only adds to the depth check: if it fails, the run
  // goes on without it and says so.
  const depthQuery = picksDepthQuery(spots, COLLECT_DAYS + 1);
  const depth = await openMeteo(forecastUrl(depthQuery))
    .then(async (r) => (r.ok ? parseForecast(await r.json(), depthQuery, { now: runAt }) : failed(`HTTP ${r.status} ${r.statusText}`)))
    .catch((e: unknown) => failed(e instanceof Error ? e.message : String(e)));
  // The bottom's temperature at its base point (#236), its own request: if it fails, the bottom takes the
  // top's moved down, as before, and the run says so. Only the bottom's pipeline reads it; scores don't.
  const baseQuery = basePointQuery(spots, COLLECT_DAYS + 1);
  const base: Parsed<SpotSeries> = baseQuery.locations.length
    ? await openMeteo(forecastUrl(baseQuery))
        .then(async (r) => (r.ok ? parseForecast(await r.json(), baseQuery, { now: runAt }) : baseFailed(`HTTP ${r.status} ${r.statusText}`)))
        .catch((e: unknown) => baseFailed(e instanceof Error ? e.message : String(e)))
    : { series: [], problems: [], coverage: [] };
  const { series, problems, coverage } = withBaseTemperatures(mergeSeries(main, depth), base);
  if (series.length === 0) throw new Error(`Open-Meteo: no spot has data${problems.length ? ` (${problems[0]})` : ''}`);

  // Avalanche bulletins (#185): today's and tomorrow's of each feed; a day without one stays 'unknown'. The
  // short-range ensembles (#102) at the same time: scoring's confidence reads them. And the snow stations
  // (#234), which anchor our snowpack where they stand for a spot's height.
  const known = new Set(spots.map((s) => s.id));
  // What's open at each resort (#252, ADR 0018), for lift powder and piste.
  const [bulletins, shortRange, stations, open] = await Promise.all([
    readBulletins(retrying(fetchFn, { ...retry, label: 'avalanche bulletin' }), spots, now),
    readShortRange(openMeteo, spots),
    readStations(fetchFn, retry, (opts.stations ?? STATIONS).filter((st) => known.has(st.spotId)), now),
    readLiftStatus(retrying(fetchFn, { ...retry, label: 'LiftRadar' }), spots),
  ]);
  const report = picks(spots, series, {
    now: runAt,
    days: COLLECT_DAYS,
    top: 3,
    // #198: the rule lives here; today's snow still goes into `snow` below.
    from: firstScoredDate(runAt),
    problems: [...problems, ...bulletins.problems, ...shortRange.problems, ...stations.problems, ...open.problems],
    coverage,
    avalanche: bulletins.table,
    shortRange: shortRange.runs,
    stations: stations.picks,
    liftStatus: open.table,
    tours: opts.tours ?? TOURS,
  });
  // The forecast part only: from the start of today, UTC.
  const from = `${runAt.slice(0, 10)}T00:00:00Z`;
  const history = await Promise.all(
    series.filter((s) => known.has(s.id)).map(async (s) => ({ spotId: s.id, gz: await gzipBase64(historyRow(s, from)) })),
  );
  // New snow per spot and forecast day, for the snowfall heads-up (#84).
  const snow: SnowSummary = {};
  // And what has fallen today so far, for the short-range runs' day 1 (#192 review): the same count.
  const fallenToday: Record<string, number> = {};
  for (const s of series.filter((x) => known.has(x.id))) {
    const local = localise(s.times, DEFAULT_SCORING);
    snow[s.id] = daySnow(s, forecastDates(local, runAt, COLLECT_DAYS), DEFAULT_SCORING, local);
    fallenToday[s.id] = snowSoFarTodayCm(s, now.getTime(), DEFAULT_SCORING, local);
  }
  const run: SharedRun = {
    runAt,
    ranking: report.ranked,
    spotNames: report.spotNames,
    problems: report.problems,
    coverage: report.coverage,
    history,
    snow,
    ...(report.facts && { facts: report.facts }),
    avalanche: bulletins.table,
    ...(Object.keys(shortRange.runs).length > 0 && { shortRange: shortRangeSummary(shortRange.runs, now.getTime(), DEFAULT_SCORING, fallenToday) }),
    ...(report.stations && { stations: report.stations }),
    ...(report.liftStatus && { liftStatus: report.liftStatus }),
  };
  if (!opts.ensemble && !ensembleDue(now.getTime())) return run;
  const ahead = await planAhead(openMeteo, spots, now);
  return { ...run, problems: [...run.problems, ...ahead.problems], ...(ahead.planAhead ? { planAhead: ahead.planAhead } : {}) };
}

/**
 * The avalanche bulletins (#185, ADR 0004): today's and tomorrow's file of every feed the catalogue names,
 * each tried again on a passing fault like the forecast. They only add to the run: a failed or missing
 * file is a problem line (tomorrow's is often not out yet, so only today's is), and its spots stay
 * 'unknown'. Never a guessed level.
 */
async function readBulletins(get: typeof fetch, spots: Spot[], now: Date): Promise<{ table: AvalancheTable; problems: string[] }> {
  const today = localDate(now.getTime(), DEFAULT_SCORING.daytime.timeZone);
  const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const problems: string[] = [];
  const read = await Promise.all(
    feedsOf(spots).flatMap((feed) =>
      [today, tomorrow].map(async (date) => {
        try {
          const res = await get(bulletinUrl(feed, date));
          if (res.ok) return parseBulletins(await res.json());
          if (date === today) problems.push(`avalanche bulletin ${feed} for ${date}: HTTP ${res.status}`);
        } catch (e) {
          if (date === today) problems.push(`avalanche bulletin ${feed} for ${date}: ${e instanceof Error ? e.message : String(e)}`);
        }
        return [];
      }),
    ),
  );
  return { table: avalancheTable(spots, read.flat(), [today, tomorrow]), problems: problems.sort() };
}

/**
 * The snow stations (#234, ADR 0017), read every run: the collector keeps nothing between runs. Each source
 * alone, each tried again on a passing fault under its own label: OGIMET's SYNOP lines once per WMO block, one
 * block after the other (one volunteer server, so gently), ČHMÚ's daily file per station (last month's too on
 * days 1–3), GeoSphere's current values in one request. A source or file that fails is a problem line and its
 * heights stay model-only; the run goes on. Then the latest usable reading per spot and height (`pickReadings`).
 */
export async function readStations(fetchFn: typeof fetch, retry: RetryOptions, stations: Station[], now: Date): Promise<{ picks: StationPicks; problems: string[] }> {
  const at = now.getTime();
  const problems: string[] = [];
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
  /** `missingIsFine`: a 404 is expected, not a problem (this month's ČHMÚ file on days 1–3). */
  const get = async (label: string, url: string, what: string, missingIsFine = false): Promise<Response | null> => {
    try {
      const res = await retrying(fetchFn, { ...retry, label })(url);
      if (res.ok) return res;
      if (!(missingIsFine && res.status === 404)) problems.push(`${what}: HTTP ${res.status}`);
    } catch (e) {
      problems.push(`${what}: ${why(e)}`);
    }
    return null;
  };
  const synop = async () => {
    const out: MeasuredByStation = {};
    for (const block of synopBlocks(stations)) {
      const res = await get('OGIMET', ogimetUrl(block, at), `snow stations, SYNOP block ${block} (OGIMET)`);
      if (res) Object.assign(out, parseSynop(await res.text()));
    }
    return out;
  };
  const chmi = async () => {
    const named = new Map(stations.filter((st) => st.source === 'chmi').map((st) => [st.stationId, st.name]));
    const files = await Promise.all(
      [...named].flatMap(([wsi, name]) => {
        const urls = chmiUrls(wsi, at);
        return urls.map(async (url, i) => {
          const what = `snow station ${name} (ČHMÚ)`;
          // ČHMÚ is about 2 days behind: on days 1–3 (when last month's is read too) this month's file may not exist yet.
          const res = await get('ČHMÚ', url, what, i === 0 && urls.length > 1);
          const parsed = res ? parseChmiDaily(await res.json().catch(() => null)) : null;
          if (res && !parsed) problems.push(`${what}: not a daily file`);
          return parsed ?? {};
        });
      }),
    );
    const out: MeasuredByStation = {};
    for (const file of files) for (const [id, ms] of Object.entries(file)) (out[id] ??= []).push(...ms);
    return out;
  };
  const geosphere = async () => {
    const ids = [...new Set(stations.filter((st) => st.source === 'geosphere').map((st) => st.stationId))];
    if (!ids.length) return {};
    const what = 'snow stations (GeoSphere)';
    const res = await get('GeoSphere', geosphereUrl(ids), what);
    const parsed = res ? parseGeosphere(await res.json().catch(() => null)) : null;
    if (res && !parsed) problems.push(`${what}: not a current-values answer`);
    return parsed ?? {};
  };
  const [s, c, g] = await Promise.all([synop(), chmi(), geosphere()]);
  return { picks: pickReadings(stations, { synop: s, chmi: c, geosphere: g }, at, DEFAULT_SCORING), problems: problems.sort() };
}

/** Who's asking, as LiftRadar's terms want: powdog and where to reach it (#252, ADR 0018). */
export const LIFTRADAR_USER_AGENT = 'powdog (+https://github.com/adamchrabaszcz/powdog)';

/**
 * What's open (#252, ADR 0018): LiftRadar's index, then each mapped resort's own file and details, every run (the
 * collector keeps nothing between runs; 4 runs a day stay under its one read per file per hour). Each request is
 * tried again on a passing fault, under its own label (`get`). The index failing is one problem line and no
 * resort has a status; a resort missing from it, or a file of its that fails, is a problem line and that spot has
 * none. A resort with no report is left out quietly. The run goes on either way: those spots score as before.
 */
export async function readLiftStatus(get: typeof fetch, spots: Spot[]): Promise<{ table: LiftStatusTable; problems: string[] }> {
  const mapped = mappedSpots(spots);
  if (!mapped.length) return { table: {}, problems: [] };
  const problems: string[] = [];
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const init = { headers: { 'user-agent': LIFTRADAR_USER_AGENT } };
  /** The answer's JSON, or null with a problem line: a failed request, or not JSON (a missing resort is 404 HTML). */
  const read = async (url: string, what: string): Promise<unknown> => {
    try {
      const res = await get(url, init);
      if (res.ok) return await res.json();
      problems.push(`${what}: HTTP ${res.status}`);
    } catch (e) {
      problems.push(`${what}: ${why(e)}`);
    }
    return null;
  };
  const index = parseIndex(await read(liftradarIndexUrl(), 'LiftRadar index'));
  if (!index) {
    if (!problems.length) problems.push('LiftRadar index: not an index');
    return { table: {}, problems };
  }
  const table: LiftStatusTable = {};
  await Promise.all(
    mapped.map(async ({ spot, ref }) => {
      const entry = index[ref];
      if (!entry) {
        problems.push(`LiftRadar ${spot.name} (${ref}): not in the index`);
        return;
      }
      if (entry.status === 'no_report') return;
      const [details, resort] = await Promise.all([read(liftradarDetailsUrl(ref), `LiftRadar ${spot.name} details`), read(liftradarResortUrl(ref), `LiftRadar ${spot.name}`)]);
      if (details === null || resort === null) return;
      const [d, r] = [parseDetails(details), parseResort(resort)];
      if (!d || !r) {
        problems.push(`LiftRadar ${spot.name}: not a resort’s file`);
        return;
      }
      const status = liftStatus(entry, d, r, spot.topLifts);
      if (status) table[spot.id] = status;
    }),
  );
  return { table, problems: problems.sort() };
}

/**
 * The short-range ensembles (#102, ADR 0003): ICON-D2-EPS for the spots in its area and ICON-EU-EPS for all,
 * every run, their runs pooled per spot. They only add to the run: a failed request is a problem line, and
 * scoring's confidence goes on with the models' spread alone (and the other request's runs, if any).
 */
async function readShortRange(openMeteo: typeof fetch, spots: Spot[]): Promise<{ runs: ShortRangeRuns; problems: string[] }> {
  const read = await Promise.all(
    shortRangeQueries(spots).map(async (query) => {
      const failure = (why: string) => ({ series: [], problems: [`Open-Meteo ensemble request (${MODEL_LABELS[query.model]}) failed: ${why}`] });
      try {
        const res = await openMeteo(ensembleUrl(query));
        if (!res.ok) return failure(`HTTP ${res.status} ${res.statusText}`);
        return parseEnsemble(await res.json(), query);
      } catch (e) {
        return failure(e instanceof Error ? e.message : String(e));
      }
    }),
  );
  return { runs: pooledRuns(read.flatMap((r) => r.series)), problems: read.flatMap((r) => r.problems) };
}

/**
 * Plan ahead (#144): ECMWF's ensemble, once a day. It only adds to the run: a failure is one problem
 * line, the run goes on, and the Worker keeps showing the last plan ahead it has. A partly usable answer
 * gives its windows and its problems too (#145 review), so a range without data never reads as no snow.
 */
async function planAhead(openMeteo: typeof fetch, spots: Spot[], now: Date): Promise<{ planAhead?: PlanAhead; problems: string[] }> {
  const query = planAheadQuery(spots);
  const failure = (why: string) => ({ problems: [`Open-Meteo ensemble request (plan ahead) failed: ${why}`] });
  try {
    const res = await openMeteo(ensembleUrl(query));
    if (!res.ok) return failure(`HTTP ${res.status} ${res.statusText}`);
    const parsed = parseEnsemble(await res.json(), query);
    if (parsed.series.length === 0) return failure(parsed.problems[0] ?? 'no spot has data');
    const ranges = Object.fromEntries(spots.map((s) => [s.id, s.range]));
    // The windows for the heads-up and the menu bar; every spot's days for the phone page's strip (#178),
    // and each run's cm per day for its storms (#196).
    return {
      planAhead: {
        at: now.toISOString(),
        windows: snowWindows(parsed.series, ranges, now.getTime()),
        days: snowDays(parsed.series, now.getTime()),
        runs: snowRuns(parsed.series, now.getTime()),
      },
      problems: parsed.problems,
    };
  } catch (e) {
    return failure(e instanceof Error ? e.message : String(e));
  }
}

/** Sends a run, signed with the shared key, to the Worker's `/api/ingest`. */
export async function send(fetchFn: typeof fetch, url: string, key: string, run: SharedRun, now: Date): Promise<{ ok: boolean; status: number; text: string }> {
  const body = JSON.stringify(run);
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', [TIMESTAMP_HEADER]: timestamp, [SIGNATURE_HEADER]: await signature(key, timestamp, body) },
    body,
  });
  return { ok: res.ok, status: res.status, text: await res.text() };
}
