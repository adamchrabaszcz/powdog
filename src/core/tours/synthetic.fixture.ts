// A made-up valley for the tours tests (#337): a slope of 18° falling south from a ridge with a peak to a flat
// valley floor at 800 m, a road along the valley, a car park below 1,100 m at its west end, a track from the car park
// east along the valley and then straight up to the peak, and a lift from the valley to the ridge. Cells of about
// 30 m, as Copernicus GLO-30 at 50°N. Every name is made up.

import { cellLonLat, latOf, lonOf, terrainOf } from './grid.ts';
import type { OsmElement, Raster } from './types.ts';

export const W = 80;
export const H = 100;
export const VALLEY_ROW = 90;
export const ROAD_ROW = 92;
export const SLOPE_DEG = 18;
const LAT0 = 50.1;
const LON0 = 15.5;
const DLAT = 1 / 3600;
const DLON = 1.5 / 3600;

/** Heights: the slope above the valley row, flat below; `extra` adds to a cell's height. */
export function syntheticRaster(extra: (x: number, y: number) => number = () => 0): Raster {
  const dy = DLAT * 110_574;
  const data = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data[y * W + x] = 800 + Math.max(0, VALLEY_ROW - y) * dy * Math.tan((SLOPE_DEG * Math.PI) / 180) + extra(x, y);
  return { w: W, h: H, data, lon0: LON0, lat0: LAT0, dlon: DLON, dlat: DLAT };
}

const terrain = terrainOf(syntheticRaster());
/** A cell's centre as an OSM point. */
export const at = (x: number, y: number) => ({ lat: latOf(terrain, y), lon: lonOf(terrain, x) });
export const lonLatAt = (x: number, y: number) => cellLonLat(terrain, y * W + x);
const way = (id: number, tags: Record<string, string>, cells: [number, number][]): OsmElement => ({ type: 'way', id, tags, geometry: cells.map(([x, y]) => at(x, y)) });
const node = (id: number, tags: Record<string, string>, x: number, y: number): OsmElement => ({ type: 'node', id, tags, ...at(x, y) });

export const PEAK = [40, 3] as const;
export const CAR_PARK = [20, 93] as const;

export function syntheticElements(opts: { carPark?: boolean; lift?: boolean } = {}): OsmElement[] {
  const out: OsmElement[] = [
    node(1, { natural: 'peak', name: 'Example Peak', ele: '1698' }, ...PEAK),
    way(10, { highway: 'unclassified', name: 'Example Road' }, [
      [2, ROAD_ROW],
      [77, ROAD_ROW],
    ]),
    way(11, { highway: 'track' }, [
      [CAR_PARK[0], ROAD_ROW],
      [40, ROAD_ROW],
      [40, 5],
    ]),
  ];
  if (opts.carPark ?? true) out.push(node(2, { amenity: 'parking', name: 'Example car park' }, ...CAR_PARK));
  if (opts.lift)
    out.push(
      way(20, { aerialway: 'chair_lift', name: 'Example Lift' }, [
        [65, ROAD_ROW + 1],
        [65, 10],
      ]),
    );
  return out;
}
