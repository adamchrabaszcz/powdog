// The collector (#76, ADR 0012): fetch the forecasts, score every spot, mode and date with the core, and
// send the shared run, signed, to the Worker. Web-standard APIs only (fetch, CompressionStream, Web
// Crypto), no Node: on Workers Paid the Worker's scheduled() could call these as they are.

import { historyRow } from '../core/history.ts';
import { type Parsed, type SpotSeries, forecastUrl, mergeSeries, parseForecast } from '../core/open-meteo.ts';
import { forecastDates, picks, picksDepthQuery, picksQuery } from '../core/picks/index.ts';
import { DEFAULT_SCORING, localise } from '../core/scoring/index.ts';
import { type SnowSummary, daySnow } from '../core/snowfall.ts';
import type { Spot } from '../core/spots.ts';
import type { SharedRun } from '../core/store.ts';
import { SIGNATURE_HEADER, TIMESTAMP_HEADER } from '../worker/ingest.ts';
import { signature } from '../worker/sign.ts';

/** A request that brought nothing: one problem line, so the run says what it went without. */
const failed = (why: string): Parsed<SpotSeries> => ({ series: [], problems: [`Open-Meteo snow depth request (KNMI) failed: ${why}`], coverage: [] });

/** Today and the next two days, as `npm run picks`. */
export const COLLECT_DAYS = 3;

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
 * is sent and the latest good run stays.
 */
export async function collect(fetchFn: typeof fetch, now: Date, spots: Spot[]): Promise<SharedRun> {
  // One day more than scored: Open-Meteo counts its days in UTC, so the evening run (22:17 UTC) would
  // otherwise miss the last local day, and the snowfall heads-up (#84) needs the lead time.
  const query = picksQuery(spots, COLLECT_DAYS + 1);
  const res = await fetchFn(forecastUrl(query));
  if (!res.ok) throw new Error(`Open-Meteo: HTTP ${res.status} ${res.statusText}`);
  const runAt = now.toISOString();
  const main = parseForecast(await res.json(), query, { now: runAt });
  // KNMI's snow depth comes on its own (#119). It only adds to the depth check: if it fails, the run
  // goes on without it and says so.
  const depthQuery = picksDepthQuery(spots, COLLECT_DAYS + 1);
  const depth = await fetchFn(forecastUrl(depthQuery))
    .then(async (r) => (r.ok ? parseForecast(await r.json(), depthQuery, { now: runAt }) : failed(`HTTP ${r.status} ${r.statusText}`)))
    .catch((e: unknown) => failed(e instanceof Error ? e.message : String(e)));
  const { series, problems, coverage } = mergeSeries(main, depth);
  if (series.length === 0) throw new Error(`Open-Meteo: no spot has data${problems.length ? ` (${problems[0]})` : ''}`);

  const report = picks(spots, series, { now: runAt, days: COLLECT_DAYS, top: 3, problems, coverage });
  // The forecast part only: from the start of today, UTC.
  const from = `${runAt.slice(0, 10)}T00:00:00Z`;
  const known = new Set(spots.map((s) => s.id));
  const history = await Promise.all(
    series.filter((s) => known.has(s.id)).map(async (s) => ({ spotId: s.id, gz: await gzipBase64(historyRow(s, from)) })),
  );
  // New snow per spot and forecast day, for the snowfall heads-up (#84).
  const snow: SnowSummary = {};
  for (const s of series.filter((x) => known.has(x.id))) {
    const local = localise(s.times, DEFAULT_SCORING);
    snow[s.id] = daySnow(s, forecastDates(local, runAt, COLLECT_DAYS), DEFAULT_SCORING, local);
  }
  return { runAt, ranking: report.ranked, spotNames: report.spotNames, problems: report.problems, coverage: report.coverage, history, snow };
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
