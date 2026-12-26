// A line's own steepness (#337, decision 4): at each point, the height it loses over the stretch ± `window` points
// around it, as an angle, so the 30 m terrain's jumps don't blotch the line (±4 points of 10 m: about 90 m). The
// track's grade, not the terrain's slope under it: a traverse across a steep face is gentle. No I/O.

import { metresBetween } from './geometry.ts';
import type { LonLatEle } from './types.ts';

/** Each point's grade, degrees. A line on the flat is 0 everywhere. */
export function grades(points: readonly LonLatEle[], window: number): number[] {
  // the distance along the line to each point, so each window's length is a subtraction
  const along = [0];
  for (let k = 1; k < points.length; k++) along.push(along[k - 1]! + metresBetween(points[k - 1]!, points[k]!));
  return points.map((_, k) => {
    const a = Math.max(0, k - window);
    const b = Math.min(points.length - 1, k + window);
    const d = along[b]! - along[a]!;
    return d > 0 ? (Math.atan(Math.abs(points[a]![2] - points[b]![2]) / d) * 180) / Math.PI : 0;
  });
}
