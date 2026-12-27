import { describe, expect, it } from 'vitest';
import { emptyMask, inMask, markDisk } from './area-mask.ts';
import { type LoopContext, type LoopShape, loopsInArea } from './area-loops.ts';
import { terrainOf } from './grid.ts';
import { DEFAULT_TOURS } from './settings.ts';
import { at, syntheticRaster } from './synthetic.fixture.ts';
import type { LonLat } from './types.ts';

const S = DEFAULT_TOURS.area;
const t = terrainOf(syntheticRaster());
const lonLat = (x: number, y: number): LonLat => [at(x, y).lon, at(x, y).lat];
/** A straight line between two cells, a point every cell. */
const line = (from: [number, number], to: [number, number]): LonLat[] => {
  const n = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]));
  return Array.from({ length: n + 1 }, (_, k) => lonLat(Math.round(from[0] + ((to[0] - from[0]) * k) / n), Math.round(from[1] + ((to[1] - from[1]) * k) / n)));
};
const split = (base: [number, number], top: [number, number], end: [number, number]): LoopShape => ({ mode: 'split', base: lonLat(...base), stations: [lonLat(...base)], main: line(top, end), out: line(end, base), up: line(base, top) });
const ctx = (over: Partial<LoopContext> = {}): LoopContext => ({ liftMask: emptyMask(t), joinedBottoms: [], liftTops: [], start: lonLat(70, 3), tops: [], point: lonLat(20, 80), village: false, spotLifts: false, ...over });

describe('loopsInArea (#350)', () => {
  it('a village spot keeps the tour from a car park near the village, up to another top, whole', () => {
    // from the village car park to a far top, its descent nowhere near the spot's point or the start
    const tour = split([20, 93], [10, 3], [5, 40]);
    const village = loopsInArea(t, [tour], ctx({ village: true }), S);
    expect(village.kept).toEqual([0]);
    expect(inMask(t, village.mask, lonLat(10, 3))).toBe(true);
    // whole: the ride-out and the way up add their strips too
    expect(inMask(t, village.mask, lonLat(20, 93))).toBe(true);
    expect(loopsInArea(t, [tour], ctx({ village: false }), S).kept).toEqual([]);
  });

  it('keeps a lift loop starting at a joined lift’s bottom, and drops one far from it', () => {
    const lift = (base: [number, number]): LoopShape => ({ mode: 'lift', base: lonLat(...base), stations: [lonLat(...base)], main: line([base[0], 10], [base[0], 88]), out: line([base[0], 88], base), up: [] });
    const got = loopsInArea(t, [lift([10, 93]), lift([65, 93])], ctx({ joinedBottoms: [lonLat(65, 93)], spotLifts: true, liftTops: [lonLat(65, 10)], start: lonLat(65, 10) }), S);
    expect(got.kept).toEqual([1]);
    expect(inMask(t, got.mask, lonLat(65, 50))).toBe(true);
    expect(inMask(t, got.mask, lonLat(10, 50))).toBe(false);
  });

  it('keeps a lift loop whose base sits at a tow that never joins, when another of its stations is a joined lift’s bottom (#374)', () => {
    // a base of two lifts at the busier one's bottom (40, 93); the other lift, from (65, 93), is the joined one
    const lift = (stations: LonLat[]): LoopShape => ({ mode: 'lift', base: lonLat(40, 93), stations, main: line([40, 10], [40, 88]), out: line([40, 88], [40, 93]), up: [] });
    const area = ctx({ joinedBottoms: [lonLat(65, 93)], spotLifts: true, liftTops: [lonLat(65, 10)], start: lonLat(65, 10) });
    expect(loopsInArea(t, [lift([lonLat(40, 93), lonLat(65, 93)])], area, S).kept).toEqual([0]);
    expect(loopsInArea(t, [lift([lonLat(40, 93)])], area, S).kept).toEqual([]);
  });

  it('a summit tour from a far car park adds only its descent; so does one whose way up enters the lift area', () => {
    const start = lonLat(40, 3);
    const summit = split([75, 98], [40, 4], [40, 60]);
    const got = loopsInArea(t, [summit], ctx({ start }), S);
    expect(got.kept).toEqual([0]);
    expect(inMask(t, got.mask, lonLat(40, 30))).toBe(true);
    expect(inMask(t, got.mask, lonLat(75, 98))).toBe(false);
    // the lift area round the way up's middle, far from the car park
    const liftMask = emptyMask(t);
    markDisk(t, liftMask, lonLat(60, 50), 100);
    // its top far from the start and its descent far from the spot's point: only the way up can bring it in
    const viaLifts = split([75, 98], [70, 4], [40, 60]);
    const up = { ...viaLifts, up: [...line([75, 98], [60, 50]), ...line([60, 50], [70, 4])] };
    const far = { start: lonLat(5, 3), point: lonLat(5, 95) };
    expect(loopsInArea(t, [up], ctx(far), S).kept).toEqual([]);
    const joined = loopsInArea(t, [up], ctx({ ...far, liftMask }), S);
    expect(joined.kept).toEqual([0]);
    expect(inMask(t, joined.mask, lonLat(55, 30))).toBe(true);
    expect(inMask(t, joined.mask, lonLat(75, 98))).toBe(false);
  });

  it('keeps a summit tour from one of the spot’s extra tops, far from its start, with only its descent (#372)', () => {
    // its descent starts about 2.9 km from the start, and passes nowhere near the spot's point
    const start = lonLat(1, 1);
    const fromTop = split([40, 98], [78, 60], [78, 95]);
    expect(loopsInArea(t, [fromTop], ctx({ start }), S).kept).toEqual([]);
    const got = loopsInArea(t, [fromTop], ctx({ start, tops: [lonLat(76, 58)] }), S);
    expect(got.kept).toEqual([0]);
    expect(inMask(t, got.mask, lonLat(78, 80))).toBe(true);
    expect(inMask(t, got.mask, lonLat(40, 98))).toBe(false);
  });

  it('with no summit tour and no lift at the start, keeps the tours whose descent passes the spot’s point', () => {
    const past = split([75, 98], [70, 10], [20, 75]);
    const away = split([75, 98], [70, 10], [70, 60]);
    expect(loopsInArea(t, [past, away], ctx({ start: lonLat(5, 3) }), S).kept).toEqual([0]);
    // a lift at the start: no fallback
    expect(loopsInArea(t, [past, away], ctx({ start: lonLat(5, 3), spotLifts: true, liftTops: [lonLat(5, 4)] }), S).kept).toEqual([]);
  });
});
