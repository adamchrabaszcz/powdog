import { describe, expect, it } from 'vitest';
import { drainage, filledHeights, liftArea } from './area-lifts.ts';
import { liftsOf } from './bases.ts';
import { metresBetween, segmentDistanceM } from './geometry.ts';
import { cellLonLat, terrainOf } from './grid.ts';
import { DEFAULT_TOURS } from './settings.ts';
import { at, syntheticRaster } from './synthetic.fixture.ts';
import type { LonLat, OsmElement } from './types.ts';

const S = DEFAULT_TOURS.area;
const lift = (id: number, from: [number, number], to: [number, number]): OsmElement => ({ type: 'way', id, tags: { aerialway: 'chair_lift', name: `Example Lift ${id}` }, geometry: [at(...from), at(...to)] });
const lonLat = (x: number, y: number): LonLat => [at(x, y).lon, at(x, y).lat];
const cellsOf = (mask: Uint8Array) => mask.reduce((a, v) => a + v, 0);

describe('filledHeights and drainage (#350)', () => {
  it('fills a pit to its spill point, so every cell drains somewhere', () => {
    // a pit 60 m deep in the middle of the slope: it spills over its lower rim, about 30 m up
    const t = terrainOf(syntheticRaster((x, y) => (Math.hypot(x - 40, y - 50) < 3 ? -60 : 0)));
    const z = filledHeights(t);
    const pit = 50 * t.w + 40;
    expect(z[pit]!).toBeGreaterThan(t.z[pit]! + 10);
    const d = drainage(t);
    // every cell but those on the grid's edge and the flats' outlets has somewhere to go: the lists hold nearly all
    expect(d.from.length).toBeGreaterThan(t.n - 2 * (t.w + t.h));
  });
});

describe('liftArea (#350)', () => {
  it('caps a valley lift’s drainage to capM from its line: it doesn’t take the whole valley', () => {
    // a valley running south along column 40: both sides drain to it, and down it to the lift's bottom
    const t = terrainOf(syntheticRaster((x) => 10 * Math.abs(x - 40)));
    const lifts = liftsOf(t, [lift(1, [40, 93], [40, 60])]);
    const start = lonLat(40, 60);
    const uncapped = liftArea(t, lifts, start, { ...S, capM: 1e9 });
    const capped = liftArea(t, lifts, start, { ...S, capM: 300 });
    expect(capped.joined).toEqual([0]);
    const [bottom, top] = [lonLat(40, 93), lonLat(40, 60)];
    const farFromLine = (mask: Uint8Array) => mask.reduce((n, v, i) => (v && segmentDistanceM(cellLonLat(t, i), bottom, top) > 300 && metresBetween(cellLonLat(t, i), bottom) > S.outletM ? n + 1 : n), 0);
    // without the cap, the faces far up and across the valley come in; with it, none
    expect(farFromLine(uncapped.mask)).toBeGreaterThan(1000);
    expect(farFromLine(capped.mask)).toBe(0);
    expect(cellsOf(capped.mask)).toBeLessThan(cellsOf(uncapped.mask) / 3);
  });

  it('joins a lift reaching into the area when it rises 100 m, not a smaller tow', () => {
    const t = terrainOf(syntheticRaster());
    // the main lift seeds; a 200 m lift in its faces joins; a 50 m tow there doesn't
    const lifts = liftsOf(t, [lift(1, [65, 93], [65, 10]), lift(2, [62, 50], [62, 45]), lift(3, [60, 60], [60, 40])]);
    const rise = (k: number) => t.z[lifts[k]!.top]! - t.z[lifts[k]!.bottom]!;
    expect(rise(1)).toBeLessThan(S.liftMinRiseM);
    expect(rise(2)).toBeGreaterThan(S.liftMinRiseM);
    const area = liftArea(t, lifts, lonLat(65, 10), S);
    expect(area.mask[lifts[1]!.bottom]).toBe(1);
    expect(area.joined.sort()).toEqual([0, 2]);
  });

  it('doesn’t seed from a tow at the start: the area stays empty', () => {
    const t = terrainOf(syntheticRaster());
    const lifts = liftsOf(t, [lift(2, [62, 50], [62, 45])]);
    const area = liftArea(t, lifts, lonLat(62, 45), S);
    expect(area.joined).toEqual([]);
    expect(cellsOf(area.mask)).toBe(0);
  });
});
