import { describe, expect, it } from 'vitest';
import { areaStart, pointAtTop } from './area-start.ts';
import { liftsOf } from './bases.ts';
import { heightAt, terrainOf } from './grid.ts';
import { DEFAULT_TOURS } from './settings.ts';
import { at, syntheticRaster } from './synthetic.fixture.ts';
import type { LonLat, OsmElement } from './types.ts';

const S = DEFAULT_TOURS.area;
const t = terrainOf(syntheticRaster());
const lonLat = (x: number, y: number): LonLat => [at(x, y).lon, at(x, y).lat];
const z = (x: number, y: number) => heightAt(t, ...lonLat(x, y));
const lift = (id: number, from: [number, number], to: [number, number]): OsmElement => ({ type: 'way', id, tags: { aerialway: 'chair_lift' }, geometry: [at(...from), at(...to)] });
// a spot down in the valley, its top about where row 30 is
const valley = { ...at(30, 85), topElevationM: Math.round(z(30, 30)), lifts: true };

describe('areaStart (#350)', () => {
  it('starts a lift spot at the top of the lift whose top is closest to the spot’s height', () => {
    const lifts = liftsOf(t, [lift(1, [60, 93], [60, 10]), lift(2, [50, 93], [50, 32])]);
    expect(areaStart(t, valley, lifts, [], S)).toEqual(lonLat(50, 32));
  });

  it('skips a lift rising under 100 m, and one too far away', () => {
    // a tow topping out at the spot's height, and a big lift beyond 4 km
    const tow = liftsOf(t, [lift(1, [50, 33], [50, 30])]);
    expect(t.z[tow[0]!.top]! - t.z[tow[0]!.bottom]!).toBeLessThan(S.liftMinRiseM);
    expect(areaStart(t, valley, tow, [], S)).toEqual([valley.lon, valley.lat]);
    const big = liftsOf(t, [lift(2, [50, 93], [50, 30])]);
    expect(areaStart(t, valley, big, [], { ...S, startWithinM: 1000 })).toEqual([valley.lon, valley.lat]);
  });

  it('without lifts: the spot’s point at its top, else the peak at its height, else the point', () => {
    const top = { ...at(30, 30), topElevationM: Math.round(z(30, 30)), lifts: false };
    expect(pointAtTop(t, top, S)).toBe(true);
    expect(areaStart(t, top, [], [{ at: lonLat(10, 5), ele: top.topElevationM }], S)).toEqual([top.lon, top.lat]);
    const low = { ...valley, lifts: false };
    expect(pointAtTop(t, low, S)).toBe(false);
    // the nearer peak at the height wins; one 100 m off, or without a height, doesn't count
    const peaks = [
      { at: lonLat(30, 40), ele: low.topElevationM + 100 },
      { at: lonLat(30, 50), ele: null },
      { at: lonLat(10, 30), ele: low.topElevationM + 20 },
      { at: lonLat(70, 30), ele: low.topElevationM - 10 },
    ];
    expect(areaStart(t, low, [], peaks, S)).toEqual(lonLat(10, 30));
    expect(areaStart(t, low, [], peaks.slice(0, 2), S)).toEqual([low.lon, low.lat]);
  });

  it('falls back to the point or peak for a lift spot with no lift near it', () => {
    expect(areaStart(t, valley, [], [{ at: lonLat(10, 30), ele: valley.topElevationM }], S)).toEqual(lonLat(10, 30));
  });
});
