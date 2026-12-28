// Which of the model's loops belong to the spot's own ski area (#350), by where they start, and the strips they
// add to it. Lift loops from a joined lift's bottom (any of their base's stations, #374); split loops from a car park next to the lift area (whole), or
// whose way up enters it (their descent only); summit tours, whose top is near the start or one of the spot's extra
// tops (#372; their descent only: draining into a descent's end pulls in whole valleys); for a village spot, split loops from car parks near the
// village, whatever top they climb; and, with no summit tour and no lift at the start, split loops whose descent
// passes the spot's point. One step: a loop kept doesn't let others in. No I/O.

import { type CellMask, lineTouches, markStrip, nearMask } from './area-mask.ts';
import { metresBetween } from './geometry.ts';
import { type Terrain, cellLonLat } from './grid.ts';
import type { Loop } from './loops.ts';
import type { ToursSettings } from './settings.ts';
import type { LonLat, Mode } from './types.ts';

/** A loop's lines as the area reads them: where it starts, its descent (top first), ride-out and way up. */
export interface LoopShape {
  mode: Mode;
  base: LonLat;
  /** Its base's places (bottom stations, car parks): a lift base groups several lifts, its point the lowest one's. */
  stations: LonLat[];
  main: LonLat[];
  out: LonLat[];
  up: LonLat[];
}

export function loopShape(t: Terrain, loop: Loop): LoopShape {
  const cells = (c: number[]) => c.map((i) => cellLonLat(t, i));
  return { mode: loop.mode, base: [loop.base.lon, loop.base.lat], stations: loop.base.places.map((p) => [p.lon, p.lat]), main: loop.main, out: cells(loop.out), up: [...cells(loop.up), ...loop.main.slice(0, 1)] };
}

/** What the loops are judged against. */
export interface LoopContext {
  /** The lift area (`liftArea`), before any loop's strip. */
  liftMask: CellMask;
  /** The joined lifts' bottom stations. */
  joinedBottoms: LonLat[];
  /** Every lift's top station, joined or not. */
  liftTops: LonLat[];
  start: LonLat;
  /** The spot's extra tops its summit tours start from too (`tourTops`, #372); empty when it has none. */
  tops: LonLat[];
  /** The spot's catalogue point, whether it's a village spot (its point isn't its top), and whether it has lifts. */
  point: LonLat;
  village: boolean;
  spotLifts: boolean;
}

type LoopSettings = Pick<ToursSettings['area'], 'seedLiftM' | 'liftBaseM' | 'splitNearM' | 'corridorM' | 'villageM' | 'hereM'>;

const within = (a: LonLat, b: LonLat, m: number) => metresBetween(a, b) <= m;

/**
 * Split loops from the top: their descent starts near the start or an extra top; with none and no lift at the start,
 * those passing the point.
 */
export function summitTours(shapes: LoopShape[], ctx: LoopContext, s: LoopSettings): Set<number> {
  const splits = shapes.flatMap((sh, k) => (sh.mode === 'split' ? [k] : []));
  const tops = [ctx.start, ...ctx.tops];
  const fromTop = new Set(splits.filter((k) => shapes[k]!.main.length && tops.some((p) => within(shapes[k]!.main[0]!, p, s.seedLiftM))));
  const liftAtStart = ctx.spotLifts && ctx.liftTops.some((p) => within(p, ctx.start, s.seedLiftM));
  if (fromTop.size || liftAtStart) return fromTop;
  return new Set(splits.filter((k) => shapes[k]!.main.some((p) => within(p, ctx.point, s.hereM))));
}

export interface AreaLoops {
  /** The kept loops, by their index in the shapes given, in order. */
  kept: number[];
  /** The lift area with the kept loops' strips. */
  mask: CellMask;
}

export function loopsInArea(t: Terrain, shapes: LoopShape[], ctx: LoopContext, s: LoopSettings): AreaLoops {
  const mask = Uint8Array.from(ctx.liftMask);
  const strip = (line: LonLat[]) => markStrip(t, mask, line, s.corridorM);
  const summit = summitTours(shapes, ctx, s);
  const kept: number[] = [];
  shapes.forEach((sh, k) => {
    if (sh.mode === 'lift') {
      // any of its stations: a base of several lifts sits at the lowest one's bottom, which may be a tow that never joins (#374)
      const stations = [sh.base, ...sh.stations];
      if (!ctx.joinedBottoms.some((b) => stations.some((p) => within(b, p, s.liftBaseM)))) return;
      kept.push(k);
      strip(sh.main);
      strip(sh.out);
      return;
    }
    // a village spot: car parks near the village count as the area's own, whatever top they climb (Pec up to Sněžka)
    const atArea = nearMask(t, ctx.liftMask, sh.base, s.splitNearM) || (ctx.village && within(sh.base, ctx.point, s.villageM));
    if (!atArea && !summit.has(k) && !lineTouches(t, ctx.liftMask, sh.up)) return;
    kept.push(k);
    strip(sh.main);
    // from the area's own car park the loop is in whole; from a far one only its descent (its ride-out runs off to that car)
    if (atArea) {
      strip(sh.out);
      strip(sh.up);
    }
  });
  return { kept, mask };
}
