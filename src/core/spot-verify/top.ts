// A spot's top height (#412, ADR 0022): Open-Meteo's height at the request's point, which a village or a car park
// can be instead of the top. It warns when the riding reaches clearly higher: a lift spot's highest LiftRadar lift
// top, a touring spot's highest terrain within the grid. No I/O.

import { ELEVATION_SOURCE } from './elevation.ts';
import { type Finding, sourced, toConfirm, unsourced } from './finding.ts';
import type { SpotVerifySettings } from './settings.ts';

/**
 * The highest riding found: a lift spot's highest lift top (`lifts`), a touring spot's highest grid point
 * (`ground`), at `m` metres; `m` null when there's nothing to compare with (`why`: the LiftRadar file's failure).
 */
export interface TopReach {
  what: 'lifts' | 'ground';
  m: number | null;
  why?: string;
}

/** A touring spot's reach: the highest of the grid's heights, null when there's none besides the point's own. */
export function groundReach(grid: (number | null)[]): TopReach {
  const around = grid.slice(1).filter((h): h is number => typeof h === 'number');
  return { what: 'ground', m: around.length ? Math.max(...grid.filter((h): h is number => typeof h === 'number')) : null };
}

/** The top the entry will carry: the height at the point, rounded; the model's own when there's none. */
export const topToCompare = (pointM: number | null, modelM: number): number => (pointM === null ? modelM : Math.round(pointM));

/**
 * topElevationM: the height at the point (`pointM`, null when the API gave none, with its `reason`). More than
 * `topMarginM` below the riding, or nothing to compare with: set, but the owner confirms it; the model's own
 * `modelM` is named when it differs.
 */
export function verifyTop(
  pointM: number | null,
  reach: TopReach,
  s: Pick<SpotVerifySettings, 'topMarginM' | 'terrainDistancesM'>,
  modelM: number,
  reason = "Open-Meteo's elevation API gave no height at the point",
): Finding {
  if (pointM === null) return unsourced('topElevationM', reason);
  const top = Math.round(pointM);
  const here = 'the height at the point';
  const proposed = modelM === top ? '' : `; the model proposed ${modelM} m`;
  if (reach.m === null) {
    const nothing = reach.what === 'lifts' ? `no LiftRadar lift tops to compare with${reach.why ? ` (${reach.why})` : ''}` : 'no heights around it to compare with';
    return toConfirm('topElevationM', top, ELEVATION_SOURCE, `${here}; ${nothing}${proposed}`);
  }
  const reachM = Math.round(reach.m);
  const above = reachM - top;
  const metres = Math.max(...s.terrainDistancesM);
  const what = reach.what === 'lifts' ? `LiftRadar's lifts reach ${reachM} m` : `the ground within ${metres} m reaches ${reachM} m`;
  if (above > s.topMarginM) {
    return toConfirm('topElevationM', top, ELEVATION_SOURCE, `${here}; ${what}, ${above} m above the point: ${reach.what === 'lifts' ? 'move the point to the top' : 'is the point the top'}?${proposed}`);
  }
  // the model's own number is named here too, so a sourced top that disagrees with it still shows both
  return sourced('topElevationM', top, ELEVATION_SOURCE, `${reach.what === 'lifts' ? `${here}; LiftRadar's lifts reach ${reachM} m` : `${here}; nothing within ${metres} m is more than ${s.topMarginM} m higher`}${proposed}`);
}
