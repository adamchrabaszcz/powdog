// Where a spot's own ski area starts (#350): for a lift spot, the top of a lift rising at least `liftMinRiseM`
// near the spot whose top is closest to the spot's height; otherwise the spot's point when it lies at that height,
// or the OpenStreetMap peak at that height nearest it, or else the point itself. No I/O.

import type { TourTop } from '../spots.ts';
import type { Lift } from './bases.ts';
import { metresBetween } from './geometry.ts';
import { type Terrain, heightAt } from './grid.ts';
import type { ToursSettings } from './settings.ts';
import type { LonLat } from './types.ts';

/** What the area needs of a catalogue spot: its point, its top's height (m a.s.l.) and whether it has lifts. */
export interface AreaSpot {
  lat: number;
  lon: number;
  topElevationM: number;
  lifts: boolean;
  /** Other tops its summit tours start from (#372), beyond its own start; absent: only its own start. */
  tourTops?: TourTop[];
}

/** A peak with its mapped height, m a.s.l. (null without an `ele` tag). */
export interface PeakAt {
  at: LonLat;
  ele: number | null;
}

type StartSettings = Pick<ToursSettings['area'], 'startWithinM' | 'topMatchM' | 'peakMatchM' | 'liftMinRiseM'>;

/** A lift's rise by the terrain under its two ends, m. */
export const liftRise = (t: Terrain, l: Lift): number => t.z[l.top]! - t.z[l.bottom]!;

const pointOfSpot = (spot: AreaSpot): LonLat => [spot.lon, spot.lat];

/** Whether the spot's point is its top (within `topMatchM` of `topElevationM`); if not, it's down in a village. */
export function pointAtTop(t: Terrain, spot: AreaSpot, s: Pick<StartSettings, 'topMatchM'>): boolean {
  return Math.abs(heightAt(t, spot.lon, spot.lat) - spot.topElevationM) <= s.topMatchM;
}

/** A lift spot's start: the top of a big enough lift near the point, its top closest to the spot's height; or null. */
function liftTopStart(t: Terrain, spot: AreaSpot, lifts: Lift[], s: StartSettings): LonLat | null {
  const point = pointOfSpot(spot);
  let best: LonLat | null = null;
  let bestOff = Infinity;
  for (const l of lifts) {
    const top: LonLat = [l.topAt.lon, l.topAt.lat];
    if (metresBetween(top, point) > s.startWithinM || liftRise(t, l) < s.liftMinRiseM) continue;
    const off = Math.abs(t.z[l.top]! - spot.topElevationM);
    if (off < bestOff) [best, bestOff] = [top, off];
  }
  return best;
}

/** The peak at the spot's height nearest its point, within `startWithinM`; or null. */
function peakStart(spot: AreaSpot, peaks: PeakAt[], s: StartSettings): LonLat | null {
  const point = pointOfSpot(spot);
  let best: LonLat | null = null;
  let bestM = Infinity;
  for (const p of peaks) {
    if (p.ele === null || Math.abs(p.ele - spot.topElevationM) > s.peakMatchM) continue;
    const m = metresBetween(p.at, point);
    if (m <= s.startWithinM && m < bestM) [best, bestM] = [p.at, m];
  }
  return best;
}

/** The point the spot's area grows from. */
export function areaStart(t: Terrain, spot: AreaSpot, lifts: Lift[], peaks: PeakAt[], s: StartSettings): LonLat {
  const fromLift = spot.lifts ? liftTopStart(t, spot, lifts, s) : null;
  if (fromLift) return fromLift;
  if (pointAtTop(t, spot, s)) return pointOfSpot(spot);
  return peakStart(spot, peaks, s) ?? pointOfSpot(spot);
}
