import { describe, expect, it } from 'vitest';
import { distanceKm } from '../stations.ts';
import { aspectDeg, areaBox, heightAt, mosaic, terrainOf, tilesFor } from './grid.ts';
import { SLOPE_DEG, syntheticRaster } from './synthetic.fixture.ts';
import type { Raster } from './types.ts';

describe('areaBox and tilesFor (#337, decision 3)', () => {
  it('reaches 6 km out from the point each way', () => {
    const box = areaBox(50.0, 19.0);
    expect(distanceKm({ lat: 50, lon: 19 }, { lat: box.n, lon: 19 })).toBeCloseTo(6, 1);
    expect(distanceKm({ lat: 50, lon: 19 }, { lat: 50, lon: box.e })).toBeCloseTo(6, 1);
    expect(areaBox(50, 19, 3).n - 50).toBeCloseTo((box.n - 50) / 2, 6);
  });

  it('names every 1° tile the box touches', () => {
    expect(tilesFor(areaBox(49.55, 19.33))).toEqual([{ lat: 49, lon: 19 }]);
    expect(tilesFor(areaBox(50.0, 19.0))).toEqual([
      { lat: 49, lon: 18 },
      { lat: 49, lon: 19 },
      { lat: 50, lon: 18 },
      { lat: 50, lon: 19 },
    ]);
  });
});

/** A 1° tile of 10 × 10 cells whose height says which tile it is and where. */
function tile(lat: number, lon: number): Raster {
  const data = new Float32Array(100);
  for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) data[y * 10 + x] = 1000 * (lat - 48) + 100 * (lon - 17) + x;
  return { w: 10, h: 10, data, lon0: lon, lat0: lat + 1, dlon: 0.1, dlat: 0.1 };
}

describe('mosaic (#337, decision 3)', () => {
  it('reads one grid from the tiles a box spans, each cell from its own tile', () => {
    const tiles = [tile(49, 18), tile(49, 19), tile(50, 18), tile(50, 19)];
    const r = mosaic(tiles, { w: 18.75, s: 49.75, e: 19.25, n: 50.25 });
    expect(r.dlon).toBe(0.1);
    const at = (lon: number, lat: number) => r.data[Math.round((r.lat0 - lat) / r.dlat) * r.w + Math.round((lon - r.lon0) / r.dlon)];
    expect(at(18.8, 50.2)).toBeCloseTo(tile(50, 18).data[8 * 10 + 8]!, 3);
    expect(at(19.1, 50.2)).toBeCloseTo(tile(50, 19).data[8 * 10 + 1]!, 3);
    expect(at(18.8, 49.8)).toBeCloseTo(tile(49, 18).data[2 * 10 + 8]!, 3);
    expect(at(19.1, 49.8)).toBeCloseTo(tile(49, 19).data[2 * 10 + 1]!, 3);
  });

  it('refuses a box with a tile missing rather than filling it in', () => {
    expect(() => mosaic([tile(49, 18), tile(49, 19), tile(50, 18)], { w: 18.75, s: 49.75, e: 19.25, n: 50.25 })).toThrow(/missing/);
  });
});

describe('terrainOf (#337)', () => {
  it('finds the slope by Horn’s method, faces it the way it falls, and reads heights between cells', () => {
    const t = terrainOf(syntheticRaster());
    expect(t.slope[40 * t.w + 40]).toBeCloseTo(SLOPE_DEG, 1);
    expect(t.slope[95 * t.w + 40]).toBe(0);
    expect(aspectDeg(t, 40, 40)).toBeCloseTo(180, 3); // falls south
    expect(aspectDeg(t, 40, 95)).toBeNull();
    const a = t.z[40 * t.w + 40]!;
    const b = t.z[41 * t.w + 40]!;
    expect(heightAt(t, t.lon0 + 40 * t.dlon, t.lat0 - 40.5 * t.dlat)).toBeCloseTo((a + b) / 2, 3);
  });
});
