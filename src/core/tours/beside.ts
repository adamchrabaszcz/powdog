// The way up beside the ride-out (#337, decision 6): where a way up stays within `withinM` of its loop's ride-out
// for at least `minM`, that stretch is its own piece marked `beside`, so the page offsets only it and both lines
// show where they share a track. No I/O.

import { lineDistanceM, metresBetween } from './geometry.ts';

/** A stretch of a line by its points' indices (both ends included; neighbouring pieces share their end point). */
export interface Piece {
  from: number;
  to: number;
  beside: boolean;
}

/** The way up's points cut into pieces beside the ride-out and away from it. */
export function besidePieces(up: readonly [number, number, ...number[]][], out: readonly [number, number, ...number[]][], s: { withinM: number; minM: number }): Piece[] {
  if (up.length < 2) return [];
  const near = up.map((p) => out.length > 0 && lineDistanceM(p, out) <= s.withinM);
  // runs of near points, kept as beside only when long enough
  const beside = near.map(() => false);
  for (let k = 0; k < up.length; ) {
    if (!near[k]) {
      k++;
      continue;
    }
    let e = k;
    let m = 0;
    while (e + 1 < up.length && near[e + 1]) {
      m += metresBetween(up[e]!, up[e + 1]!);
      e++;
    }
    if (m >= s.minM) for (let q = k; q <= e; q++) beside[q] = true;
    k = e + 1;
  }
  const pieces: Piece[] = [];
  let from = 0;
  for (let k = 1; k < up.length; k++) {
    // a segment is beside when both its ends are
    const seg = beside[k - 1]! && beside[k]!;
    const nextSeg = k + 1 < up.length ? beside[k]! && beside[k + 1]! : seg;
    if (k === up.length - 1 || seg !== nextSeg) {
      pieces.push({ from, to: k, beside: seg });
      from = k;
    }
  }
  return pieces;
}
