// The shapes the tours modules share (#337, ADR 0024): heights, the area, OpenStreetMap's elements as Overpass
// gives them (`out geom`, `out center`), and the riding modes. No I/O.

/** Heights on a regular lon/lat grid, row-major from the north-west: cell (x, y) is at `lon0 + x·dlon`, `lat0 − y·dlat`. */
export interface Raster {
  w: number;
  h: number;
  /** Metres above sea level. */
  data: Float32Array;
  lon0: number;
  lat0: number;
  /** Degrees per cell, both positive. */
  dlon: number;
  dlat: number;
}

/** An area in degrees: west, south, east, north. */
export interface Box {
  w: number;
  s: number;
  e: number;
  n: number;
}

export interface LatLon {
  lat: number;
  lon: number;
}

/** [lon, lat], GeoJSON's order. */
export type LonLat = [number, number];
/** [lon, lat, metres above sea level]. */
export type LonLatEle = [number, number, number];

/** One OpenStreetMap element as Overpass returns it with `out geom` (ways and relations) or `out center`. */
export interface OsmElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  tags?: Record<string, string>;
  lat?: number;
  lon?: number;
  center?: LatLon;
  geometry?: LatLon[];
  members?: { type: string; role?: string; geometry?: LatLon[] }[];
}

/** Split: a car park, skins up, one descent, out to the car. Lift: a lift system, a hike, a descent, out to a bottom station. */
export const MODES = ['split', 'lift'] as const;
export type Mode = (typeof MODES)[number];
