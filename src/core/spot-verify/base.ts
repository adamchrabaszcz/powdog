// A touring spot's base (#273, ADR 0022): the nearest trailhead, parking or village below the top on
// OpenStreetMap, its height from Open-Meteo's elevation API. Also a lift spot's that LiftRadar doesn't have.
// No I/O.

import { height } from './check-links.ts';
import { type Finding, sourced, unsourced } from './finding.ts';
import { type Point, metres } from './geo.ts';
import { type BaseCandidate, osmUrl } from './overpass.ts';
import type { SpotVerifySettings } from './settings.ts';

/** The candidates within `baseWithinKm`, nearest first, at most `baseMaxCandidates`: those that get a height. */
export function baseCandidates(all: BaseCandidate[], top: Point, s: Pick<SpotVerifySettings, 'baseWithinKm' | 'baseMaxCandidates'>): BaseCandidate[] {
  return all
    .map((c) => ({ c, m: metres(top, c) }))
    .filter(({ m }) => m <= s.baseWithinKm * 1000)
    .sort((a, b) => a.m - b.m)
    .slice(0, s.baseMaxCandidates)
    .map(({ c }) => c);
}

/**
 * The nearest candidate at least `baseMinDropM` below the top. `heights`: the candidates' elevations in their
 * order (`baseCandidates`), null where the API gave none.
 */
export function verifyBase(candidates: BaseCandidate[], heights: (number | null)[], top: Point, topM: number, s: Pick<SpotVerifySettings, 'baseWithinKm' | 'baseMinDropM'>): Finding {
  const index = candidates.findIndex((_, i) => {
    const h = heights[i];
    return typeof h === 'number' && h <= topM - s.baseMinDropM;
  });
  if (index < 0) return unsourced('baseElevationM', `no trailhead, parking or village on OpenStreetMap within ${s.baseWithinKm} km and ${s.baseMinDropM} m below the top`);
  const c = candidates[index]!;
  const km = (metres(top, c) / 1000).toFixed(1);
  const note = `${c.kind}${c.name ? ` ${c.name}` : ''}, ${km} km from the top; its height from Open-Meteo's elevation API`;
  return sourced('baseElevationM', Math.round(heights[index]!), osmUrl(c.ref), note, true, [height(c, 'its Open-Meteo height')]);
}
