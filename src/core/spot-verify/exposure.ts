// A new spot's sides (#273, ADR 0022): for a lift spot, which way its pistes run down, weighted by their
// length; for a touring spot, how steeply the terrain falls away from the top on each of 8 bearings. Heights
// come from Open-Meteo's elevation API, passed in. No I/O.

import type { Exposure } from '../spots.ts';
import { ELEVATION_SOURCE } from './elevation.ts';
import { type Finding, sourced, unsourced } from './finding.ts';
import { type Point, SIDES, type Side, bearing, destination, metres, sideOf } from './geo.ts';
import { OSM_SOURCE, type PisteWay } from './overpass.ts';
import type { SpotVerifySettings } from './settings.ts';

/** Each piste's two ends, first then last, in the pistes' order: the points whose heights `pisteExposure` reads. */
export const pisteEnds = (pistes: PisteWay[]): Point[] => pistes.flatMap((p) => [p.line[0]!, p.line.at(-1)!]);

const lengthM = (line: Point[]) => line.slice(1).reduce((sum, q, i) => sum + metres(line[i]!, q), 0);

/** The sides at least `minShare` of the weight faces, in the schema's order. */
function sidesAbove(weights: Map<Side, number>, minShare: number): Side[] {
  const total = [...weights.values()].reduce((a, b) => a + b, 0);
  return total > 0 ? SIDES.filter((side) => (weights.get(side) ?? 0) / total >= minShare) : [];
}

/**
 * A lift spot's sides: each piste faces the bearing from its higher end to its lower end, weighted by its
 * length; the sides with at least `pisteMinShare` of the length. `endHeights`: two per piste (`pisteEnds`).
 */
export function pisteExposure(pistes: PisteWay[], endHeights: (number | null)[], s: Pick<SpotVerifySettings, 'pisteRadiusM' | 'pisteMinShare'>): Finding {
  const weights = new Map<Side, number>();
  let used = 0;
  pistes.forEach((p, i) => {
    const [a, b] = [endHeights[2 * i], endHeights[2 * i + 1]];
    if (typeof a !== 'number' || typeof b !== 'number' || a === b) return;
    const [high, low] = a > b ? [p.line[0]!, p.line.at(-1)!] : [p.line.at(-1)!, p.line[0]!];
    const side = sideOf(bearing(high, low));
    weights.set(side, (weights.get(side) ?? 0) + lengthM(p.line));
    used++;
  });
  const sides = sidesAbove(weights, s.pisteMinShare);
  if (!sides.length) return unsourced('exposure', `no pistes with heights on OpenStreetMap within ${s.pisteRadiusM / 1000} km of the top`);
  return sourced('exposure', sides, OSM_SOURCE, `${used} pistes within ${s.pisteRadiusM / 1000} km, each facing down its fall line, by length (at least ${Math.round(s.pisteMinShare * 100)}%); end heights from Open-Meteo's elevation API`, true);
}

/** The top, then each of the 8 bearings at each of `terrainDistancesM`: one elevation call. */
export function terrainGrid(top: Point, s: Pick<SpotVerifySettings, 'terrainDistancesM'>): Point[] {
  return [top, ...SIDES.flatMap((_, i) => s.terrainDistancesM.map((m) => destination(top, i * 45, m)))];
}

/**
 * A touring spot's sides: on each bearing, the mean slope from the top's height (`heights[0]`) down to the grid's
 * points (`terrainGrid`); a side counts at `terrainMinSlopeDeg` or steeper. None steep enough: flat.
 */
export function terrainExposure(heights: (number | null)[], s: Pick<SpotVerifySettings, 'terrainDistancesM' | 'terrainMinSlopeDeg'>): Finding {
  const top = heights[0];
  if (typeof top !== 'number') return unsourced('exposure', "Open-Meteo's elevation API gave no height at the top");
  const per = s.terrainDistancesM.length;
  const slopes = SIDES.map((_, i) => {
    const angles = s.terrainDistancesM.flatMap((m, j) => {
      const h = heights[1 + i * per + j];
      return typeof h === 'number' ? [(Math.atan((top - h) / m) * 180) / Math.PI] : [];
    });
    return angles.length === per ? angles.reduce((a, b) => a + b, 0) / per : null;
  });
  if (slopes.some((x) => x === null)) return unsourced('exposure', "Open-Meteo's elevation API left out heights around the top");
  const sides: Exposure[] = SIDES.filter((_, i) => slopes[i]! >= s.terrainMinSlopeDeg);
  const exposure: Exposure[] = sides.length ? sides : ['flat'];
  return sourced(
    'exposure',
    exposure,
    ELEVATION_SOURCE,
    `the terrain's mean slope down from the top at ${s.terrainDistancesM.join(', ')} m (${SIDES.map((side, i) => `${side} ${Math.round(slopes[i]!)}°`).join(', ')}): a side at ${s.terrainMinSlopeDeg}° or steeper`,
  );
}
