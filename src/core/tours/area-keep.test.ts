import { describe, expect, it } from 'vitest';
import { heatPieces, keepInArea, pisteMask, withMargin } from './area-keep.ts';
import { emptyMask, grownMask, inMask, markDisk, pieceCells, ringCovers } from './area-mask.ts';
import { slopeAt, terrainOf } from './grid.ts';
import { DEFAULT_TOURS } from './settings.ts';
import { SLOPE_DEG, VALLEY_ROW, at, syntheticRaster } from './synthetic.fixture.ts';
import type { ToursFeature } from './tours-file.ts';
import type { LonLat } from './types.ts';

const S = { keepPlacesM: DEFAULT_TOURS.area.keepPlacesM, heat: DEFAULT_TOURS.heat };
const t = terrainOf(syntheticRaster());
const lonLat = (x: number, y: number): LonLat => [at(x, y).lon, at(x, y).lat];
const line = (from: [number, number], to: [number, number]): LonLat[] => {
  const n = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]));
  return Array.from({ length: n + 1 }, (_, k) => lonLat(Math.round(from[0] + ((to[0] - from[0]) * k) / n), Math.round(from[1] + ((to[1] - from[1]) * k) / n)));
};
const feature = (layer: string, geometry: ToursFeature['geometry'], props: Record<string, unknown> = {}): ToursFeature => ({ type: 'Feature', properties: { layer: layer as ToursFeature['properties']['layer'], source: 'test', ...props }, geometry });
const lineFeature = (layer: string, coords: LonLat[]) => feature(layer, { type: 'LineString', coordinates: coords });
const square = (x0: number, y0: number, x1: number, y1: number): LonLat[] => [lonLat(x0, y0), lonLat(x1, y0), lonLat(x1, y1), lonLat(x0, y1), lonLat(x0, y0)];

// the area: 300 m round the middle of the slope
const area = emptyMask(t);
markDisk(t, area, lonLat(40, 40), 300);
const none = { area, onPiste: emptyMask(t), loopZones: new Set<string>() };

describe('heatPieces (#350)', () => {
  it('drops the stretch along a piste and keeps the part leaving it, from the piste’s edge', () => {
    const onPiste = pisteMask(t, [line([30, 10], [30, 50])], DEFAULT_TOURS.heat.pisteM);
    // down the piste to row 50, then off it to the east
    const down = [...line([30, 10], [30, 50]), ...line([31, 52], [45, 80])];
    const pieces = heatPieces(t, down, onPiste, DEFAULT_TOURS.heat.flatDeg);
    expect(pieces).toHaveLength(1);
    const [piece] = pieces;
    // it starts at the last point on the piste, then runs off it to the line's end
    expect(piece![0]).toEqual(lonLat(30, 50));
    expect(inMask(t, onPiste, piece![1]!)).toBe(false);
    expect(piece!.at(-1)).toEqual(lonLat(45, 80));
  });

  it('drops the heat on the flat valley floor, keeping the slope above it', () => {
    const flatOnly = line([10, VALLEY_ROW + 2], [70, VALLEY_ROW + 2]);
    expect(heatPieces(t, flatOnly, emptyMask(t), DEFAULT_TOURS.heat.flatDeg)).toEqual([]);
    const intoValley = line([50, 60], [50, VALLEY_ROW + 6]);
    const [piece, ...more] = heatPieces(t, intoValley, emptyMask(t), DEFAULT_TOURS.heat.flatDeg);
    expect(more).toEqual([]);
    expect(piece![0]).toEqual(lonLat(50, 60));
    expect(piece!.length).toBeLessThan(intoValley.length - 3);
  });
});

describe('heatPieces on alpine terrain (#346)', () => {
  // the made-up valley with its slope steepened to 42° (faces over 30°, 35° and 40°), above the same flat floor
  const dy = (1 / 3600) * 110_574;
  const tan = (deg: number) => Math.tan((deg * Math.PI) / 180);
  const alpine = terrainOf(syntheticRaster((_, y) => Math.max(0, VALLEY_ROW - y) * dy * (tan(42) - tan(SLOPE_DEG))));
  const pt = (x: number, y: number): LonLat => [at(x, y).lon, at(x, y).lat];
  // down the face from row 20, onto the floor and along it
  const down = [...Array.from({ length: VALLEY_ROW + 6 - 20 + 1 }, (_, k) => pt(40, 20 + k)), ...Array.from({ length: 25 }, (_, k) => pt(41 + k, VALLEY_ROW + 6))];
  const rowOf = (p: LonLat) => Math.round((alpine.lat0 - p[1]) / alpine.dlat);

  it('keeps the heat on the steep faces and drops it on the valley floor', () => {
    expect(slopeAt(alpine, ...pt(40, 50))).toBeGreaterThan(40);
    const pieces = heatPieces(alpine, down, emptyMask(alpine), DEFAULT_TOURS.heat.flatDeg);
    expect(pieces).toHaveLength(1);
    const [piece] = pieces;
    expect(piece![0]).toEqual(pt(40, 20));
    // every point on the face is kept…
    for (const p of down.filter((q) => rowOf(q) < VALLEY_ROW - 1)) expect(piece).toContainEqual(p);
    // …and the piece ends where the floor starts: nothing along it
    expect(piece!.every((p) => rowOf(p) <= VALLEY_ROW + 1)).toBe(true);
  });
});

describe('keepInArea (#350)', () => {
  it('keeps a trail crossing the area’s edge whole, and drops one not touching it', () => {
    const crossing = lineFeature('trail', line([40, 40], [40, 5]));
    const away = feature('trail', { type: 'MultiLineString', coordinates: [line([5, 80], [15, 80])] });
    const kept = keepInArea(t, [crossing, away], none, S);
    expect(kept).toEqual([crossing]);
    // past the edge too
    expect(inMask(t, area, lonLat(40, 5))).toBe(false);
  });

  it('keeps a steep patch touching the area or around it, each class even when empty; peaks and huts near it', () => {
    const steep = feature('steep', { type: 'MultiPolygon', coordinates: [[square(38, 38, 42, 42)], [square(0, 0, 79, 99)], [square(70, 90, 75, 95)]] }, { deg: 30 });
    const empty = feature('steep', { type: 'MultiPolygon', coordinates: [[square(70, 90, 75, 95)]] }, { deg: 35 });
    const near = feature('peak', { type: 'Point', coordinates: lonLat(40, 20) });
    const far = feature('hut', { type: 'Point', coordinates: lonLat(40, 95) });
    const kept = keepInArea(t, [steep, empty, near, far], none, S);
    expect(kept.map((f) => [f.properties.layer, (f.geometry.coordinates as unknown[]).length])).toEqual([
      ['steep', 2],
      ['steep', 0],
      ['peak', 2],
    ]);
  });

  it('keeps a park zone a kept loop crosses, though it lies outside the area', () => {
    const zone = feature('park-zone', { type: 'MultiPolygon', coordinates: [[square(60, 80, 75, 95)]] }, { osm: 'way/30' });
    expect(keepInArea(t, [zone], none, S)).toEqual([]);
    expect(keepInArea(t, [zone], { ...none, loopZones: new Set(['way/30']) }, S)).toEqual([zone]);
  });

  it('keeps a park zone a kept line runs into past the area’s edge, and keeps it in place', () => {
    const zone = feature('park-zone', { type: 'MultiPolygon', coordinates: [[square(60, 80, 75, 95)]] }, { osm: 'way/31' });
    // a trail from the area down into the zone, which lies wholly outside the area
    const trail = lineFeature('trail', line([40, 40], [68, 88]));
    expect(keepInArea(t, [zone, trail], none, S)).toEqual([zone, trail]);
    // without a line into it, it goes
    expect(keepInArea(t, [zone, lineFeature('trail', line([40, 40], [40, 5]))], none, S).map((f) => f.properties.layer)).toEqual(['trail']);
  });

  it('keeps a park zone a two-point lift crosses, both its stations outside the zone', () => {
    const zone = feature('park-zone', { type: 'MultiPolygon', coordinates: [[square(60, 60, 70, 70)]] }, { osm: 'way/32' });
    // from the area, straight across the zone (wholly outside the area) and out beyond it: only its two stations
    const lift = lineFeature('lift', [lonLat(40, 40), lonLat(75, 75)]);
    expect(keepInArea(t, [zone, lift], none, S)).toEqual([zone, lift]);
  });
});

describe('ringCovers (#350)', () => {
  it('sees a ring around any separate piece of the area, not only the first one', () => {
    // two pieces: the first (by cell order) up north, the second a strip far south
    const twoPieces = emptyMask(t);
    markDisk(t, twoPieces, lonLat(40, 15), 100);
    markDisk(t, twoPieces, lonLat(40, 85), 100);
    expect(pieceCells(t, twoPieces)).toHaveLength(2);
    expect(ringCovers(t, twoPieces, square(30, 75, 50, 95))).toBe(true);
    expect(ringCovers(t, twoPieces, square(60, 40, 75, 60))).toBe(false);
  });
});

describe('withMargin (#350)', () => {
  it('grows the area, and as much round a piste reaching into it, to its far end', () => {
    const piste = line([40, 40], [75, 90]);
    const grown = withMargin(t, area, [piste, line([5, 90], [10, 95])], 200);
    const plain = grownMask(t, area, 200);
    expect(inMask(t, plain, lonLat(75, 92))).toBe(false);
    expect(inMask(t, grown, lonLat(75, 92))).toBe(true);
    // the piste not touching the area adds nothing
    expect(inMask(t, grown, lonLat(10, 95))).toBe(false);
  });
});
