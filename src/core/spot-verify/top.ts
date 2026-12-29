// A spot's top height (#412, ADR 0022): Open-Meteo's height at the request's point, which a village or a car park
// can be instead of the top. It warns when the riding reaches clearly higher: a lift spot's highest LiftRadar lift
// top, a touring spot's highest terrain within the grid. No I/O.

import { ELEVATION_SOURCE } from './elevation.ts';
import { type Finding, sourced, toConfirm, unsourced } from './finding.ts';
import type { SpotVerifySettings } from './settings.ts';

/**
 * The highest riding found: a lift spot's highest lift top (`lifts`), a touring spot's highest grid point
 * (`ground`), at `m` metres; or `no-lift-tops` for a lift spot with nothing from LiftRadar to compare with.
 */
export type TopReach = { what: 'lifts' | 'ground'; m: number } | 'no-lift-tops';

/**
 * topElevationM: the height at the point (`pointM`, null when the API gave none, with its `reason`). More than
 * `topMarginM` below the riding, or a lift spot with no lift tops to compare with: set, but the owner confirms it.
 */
export function verifyTop(
  pointM: number | null,
  reach: TopReach,
  s: Pick<SpotVerifySettings, 'topMarginM' | 'terrainDistancesM'>,
  reason = "Open-Meteo's elevation API gave no height at the point",
): Finding {
  if (pointM === null) return unsourced('topElevationM', reason);
  const top = Math.round(pointM);
  const here = 'the height at the point';
  if (reach === 'no-lift-tops') return toConfirm('topElevationM', top, ELEVATION_SOURCE, `${here}; no LiftRadar lift tops to compare with`);
  const reachM = Math.round(reach.m);
  const above = reachM - top;
  const what = reach.what === 'lifts' ? `LiftRadar's lifts reach ${reachM} m` : `the ground within ${Math.max(...s.terrainDistancesM)} m reaches ${reachM} m`;
  if (above > s.topMarginM) {
    return toConfirm('topElevationM', top, ELEVATION_SOURCE, `${here}; ${what}, ${above} m above the point: ${reach.what === 'lifts' ? 'move the point to the top' : 'is the point the top'}?`);
  }
  return sourced('topElevationM', top, ELEVATION_SOURCE, reach.what === 'lifts' ? `${here}; LiftRadar's lifts reach ${reachM} m` : `${here}; nothing within ${Math.max(...s.terrainDistancesM)} m is more than ${s.topMarginM} m higher`);
}
