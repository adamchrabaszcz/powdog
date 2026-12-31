// `npm run picks`: today's and the next days' best spots per riding mode, on real data (#36).
// The only part with I/O: two fetches to Open-Meteo and printing. Everything else is src/core.

import catalogue from '../../config/spots.json' with { type: 'json' };
import { type HomeBase, parseHomeBase } from '../core/drive.ts';
import { ensembleUrl, forecastUrl, mergeSeries, parseEnsemble, parseForecast } from '../core/open-meteo.ts';
import { basePointQuery, formatPicks, picks, picksDepthQuery, picksQuery, withBaseTemperatures } from '../core/picks/index.ts';
import { planAheadQuery } from '../core/plan-ahead.ts';
import type { Catalogue } from '../core/spots.ts';
import { type ToursBuilds, splitTours } from '../core/tours-builds.ts';
import toursBuilds from '../../config/tours-builds.json' with { type: 'json' };

const DAYS = 3;
const TOP = 3;
const HOME_LABEL = 'config/home.local.json';
const HOME_FILE = new URL(`../../${HOME_LABEL}`, import.meta.url);

async function fetchJson(url: string): Promise<unknown> {
  try {
    const res = await fetch(url);
    if (!res.ok) return { error: true, reason: `HTTP ${res.status} ${res.statusText}` };
    return await res.json();
  } catch (e) {
    return { error: true, reason: `request failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * The home base from the untracked local file (#43, ADR 0009): personal data never in the repository.
 * Missing or unreadable means no drive limit; a broken file is said once, never silently ignored.
 */
async function readHomeBase(): Promise<{ home: HomeBase | null; problem: string | null }> {
  let json: unknown;
  try {
    // A JSON import needs no Node type definitions in the CLI's tsconfig.
    json = ((await import(HOME_FILE.href, { with: { type: 'json' } })) as { default: unknown }).default;
  } catch (e) {
    const missing = e instanceof Error && 'code' in e && e.code === 'ERR_MODULE_NOT_FOUND';
    return { home: null, problem: missing ? null : `${HOME_LABEL}: not valid JSON` };
  }
  const home = parseHomeBase(json);
  return home ? { home, problem: null } : { home: null, problem: `${HOME_LABEL}: needs numeric "lat" and "lon"` };
}

const { spots } = catalogue as Catalogue;
const query = picksQuery(spots, DAYS);
// KNMI's snow depth comes on its own request (#119); a failure is a problem line, like the main one's.
const depthQuery = picksDepthQuery(spots, DAYS);
// Plan ahead (#142): ECMWF's ensemble, its own request; a failure is a problem line, not the end.
const ensembleQuery = planAheadQuery(spots);
// The bottom's temperature at its base point (#236); a failure leaves the top's moved down, said so.
const baseQuery = basePointQuery(spots, DAYS);
const now = new Date().toISOString();
const [main, depth, ensemble, base, { home, problem }] = await Promise.all([
  fetchJson(forecastUrl(query)).then((json) => parseForecast(json, query, { now })),
  fetchJson(forecastUrl(depthQuery)).then((json) => parseForecast(json, depthQuery, { now })),
  fetchJson(ensembleUrl(ensembleQuery)).then((json) => parseEnsemble(json, ensembleQuery)),
  fetchJson(forecastUrl(baseQuery))
    .then((json) => parseForecast(json, baseQuery, { now }))
    .catch((e: unknown) => ({ series: [], problems: [`Open-Meteo base temperature request failed: ${e instanceof Error ? e.message : String(e)}`], coverage: [] })),
  readHomeBase(),
]);
const { series, problems, coverage } = withBaseTemperatures(mergeSeries(main, depth), base);
const allProblems = [...problems, ...ensemble.problems, ...(problem ? [problem] : [])];
const ensembles = ensemble.series.length ? ensemble.series : null;
// The live tours builds' split loops (#340), as the collector scores with them.
const tours = splitTours(toursBuilds as ToursBuilds);
console.log(formatPicks(picks(spots, series, { now, days: DAYS, top: TOP, problems: allProblems, coverage, home, ensembles, tours })));
