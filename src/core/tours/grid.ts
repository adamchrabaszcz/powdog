// The height grid the model runs on (#337, ADR 0024): a spot's area, one grid from the 1° tiles it spans, the
// cells' size in metres, and the terrain's slope and aspect by Horn's method. No I/O.

import type { Box, LatLon, Raster } from './types.ts';

/** Metres per degree of latitude, and of longitude at the equator. */
export const M_PER_DEG_LAT = 110_574;
export const M_PER_DEG_LON = 111_320;

/** A box reaching `km` out from a point each way (decision 3: 6 km, about 12 × 12 km). */
export function areaBox(lat: number, lon: number, km = 6): Box {
  const dLat = (km * 1000) / M_PER_DEG_LAT;
  const dLon = (km * 1000) / (M_PER_DEG_LON * Math.cos((lat * Math.PI) / 180));
  return { w: lon - dLon, s: lat - dLat, e: lon + dLon, n: lat + dLat };
}

/** The 1° tiles a box touches, by their south-west corner: what the command line fetches. */
export function tilesFor(box: Box): { lat: number; lon: number }[] {
  const tiles: { lat: number; lon: number }[] = [];
  for (let lat = Math.floor(box.s); lat <= Math.floor(box.n); lat++) for (let lon = Math.floor(box.w); lon <= Math.floor(box.e); lon++) tiles.push({ lat, lon });
  return tiles;
}

/**
 * A raster's height at a point, bilinear between its cells; NaN outside it. Up to half a cell beyond its edge
 * counts as inside (clamped), so the seam between two tiles, whose edge cells are a cell apart, reads from one.
 */
export function rasterHeight(r: Raster, lon: number, lat: number): number {
  const fx = (lon - r.lon0) / r.dlon;
  const fy = (r.lat0 - lat) / r.dlat;
  if (fx < -0.5 || fy < -0.5 || fx > r.w - 0.5 || fy > r.h - 0.5) return Number.NaN;
  const x = Math.min(r.w - 1, Math.max(0, fx));
  const y = Math.min(r.h - 1, Math.max(0, fy));
  const ix = Math.min(r.w - 2, Math.floor(x));
  const iy = Math.min(r.h - 2, Math.floor(y));
  const tx = x - ix;
  const ty = y - iy;
  const d = (a: number, b: number) => r.data[b * r.w + a]!;
  return (d(ix, iy) * (1 - tx) + d(ix + 1, iy) * tx) * (1 - ty) + (d(ix, iy + 1) * (1 - tx) + d(ix + 1, iy + 1) * tx) * ty;
}

/**
 * One grid over a box from the tiles that cover it (decision 3: a box may span up to four 1° tiles), at the cell
 * size of the tile holding the box's centre and aligned to its cells, so a box inside one tile reads its cells as
 * they are. Throws when a cell has no tile under it: a missing tile is never filled in.
 */
export function mosaic(rasters: Raster[], box: Box): Raster {
  const midLon = (box.w + box.e) / 2;
  const midLat = (box.s + box.n) / 2;
  const base = rasters.find((r) => Number.isFinite(rasterHeight(r, midLon, midLat)));
  if (!base) throw new Error(`no heights at the area's centre ${midLat.toFixed(4)}, ${midLon.toFixed(4)}`);
  const c0 = Math.floor((box.w - base.lon0) / base.dlon);
  const c1 = Math.ceil((box.e - base.lon0) / base.dlon);
  const r0 = Math.floor((base.lat0 - box.n) / base.dlat);
  const r1 = Math.ceil((base.lat0 - box.s) / base.dlat);
  const w = c1 - c0 + 1;
  const h = r1 - r0 + 1;
  const lon0 = base.lon0 + c0 * base.dlon;
  const lat0 = base.lat0 - r0 * base.dlat;
  const data = new Float32Array(w * h);
  let last = base;
  for (let y = 0; y < h; y++) {
    const lat = lat0 - y * base.dlat;
    for (let x = 0; x < w; x++) {
      const lon = lon0 + x * base.dlon;
      let v = rasterHeight(last, lon, lat);
      if (!Number.isFinite(v)) {
        for (const r of rasters) {
          v = rasterHeight(r, lon, lat);
          if (Number.isFinite(v)) {
            last = r;
            break;
          }
        }
      }
      if (!Number.isFinite(v)) throw new Error(`no heights at ${lat.toFixed(4)}, ${lon.toFixed(4)}: a tile is missing`);
      data[y * w + x] = v;
    }
  }
  return { w, h, data, lon0, lat0, dlon: base.dlon, dlat: base.dlat };
}

/** The 8 steps to a neighbour, east first, clockwise on the map (y grows southwards). */
export const DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

/** The grid the model reads: heights, cell size in metres, slope in degrees, and the way between cells and degrees. */
export interface Terrain {
  w: number;
  h: number;
  n: number;
  z: Float32Array;
  lon0: number;
  lat0: number;
  dlon: number;
  dlat: number;
  /** A cell's width and height, m. */
  dx: number;
  dy: number;
  /** The length of each of the 8 steps (`DIRS`), m. */
  dist: Float64Array;
  /** Horn's slope per cell, degrees. */
  slope: Float32Array;
}

export function terrainOf(r: Raster): Terrain {
  const midLat = r.lat0 - ((r.h - 1) * r.dlat) / 2;
  const dx = r.dlon * M_PER_DEG_LON * Math.cos((midLat * Math.PI) / 180);
  const dy = r.dlat * M_PER_DEG_LAT;
  const t: Terrain = {
    w: r.w,
    h: r.h,
    n: r.w * r.h,
    z: r.data,
    lon0: r.lon0,
    lat0: r.lat0,
    dlon: r.dlon,
    dlat: r.dlat,
    dx,
    dy,
    dist: Float64Array.from(DIRS, ([a, b]) => Math.hypot(a * dx, b * dy)),
    slope: new Float32Array(r.w * r.h),
  };
  for (let y = 0; y < t.h; y++) for (let x = 0; x < t.w; x++) t.slope[y * t.w + x] = slopeDeg(t, x, y);
  return t;
}

/** A cell's height, the edge cell's beyond the grid. */
const zAt = (t: Terrain, x: number, y: number) => t.z[Math.min(t.h - 1, Math.max(0, y)) * t.w + Math.min(t.w - 1, Math.max(0, x))]!;

/** Horn's gradient at a cell: rise per metre eastwards and southwards. */
function gradient(t: Terrain, x: number, y: number): [number, number] {
  const z = (a: number, b: number) => zAt(t, x + a, y + b);
  const gx = z(1, -1) + 2 * z(1, 0) + z(1, 1) - (z(-1, -1) + 2 * z(-1, 0) + z(-1, 1));
  const gy = z(-1, 1) + 2 * z(0, 1) + z(1, 1) - (z(-1, -1) + 2 * z(0, -1) + z(1, -1));
  return [gx / (8 * t.dx), gy / (8 * t.dy)];
}

export function slopeDeg(t: Terrain, x: number, y: number): number {
  const [gx, gy] = gradient(t, x, y);
  return (Math.atan(Math.hypot(gx, gy)) * 180) / Math.PI;
}

/** The way a cell's slope faces (downhill), degrees clockwise from north; null where it's flat. */
export function aspectDeg(t: Terrain, x: number, y: number): number | null {
  const [gx, gy] = gradient(t, x, y);
  if (Math.hypot(gx, gy) < 1e-6) return null;
  // downhill is against the rise: east −gx, north +gy (gy is the rise southwards)
  return ((Math.atan2(-gx, gy) * 180) / Math.PI + 360) % 360;
}

export const lonOf = (t: Terrain, x: number) => t.lon0 + x * t.dlon;
export const latOf = (t: Terrain, y: number) => t.lat0 - y * t.dlat;
/** Fractional cell coordinates of a point. */
export const xOf = (t: Terrain, lon: number) => (lon - t.lon0) / t.dlon;
export const yOf = (t: Terrain, lat: number) => (t.lat0 - lat) / t.dlat;
export const inside = (t: Terrain, x: number, y: number) => x >= 0 && y >= 0 && x < t.w && y < t.h;

/** The cell a point falls in, or -1 outside the grid. */
export function cellAt(t: Terrain, p: LatLon): number {
  const x = Math.round(xOf(t, p.lon));
  const y = Math.round(yOf(t, p.lat));
  return inside(t, x, y) ? y * t.w + x : -1;
}

/** A cell's centre, [lon, lat]. */
export const cellLonLat = (t: Terrain, i: number): [number, number] => [lonOf(t, i % t.w), latOf(t, Math.floor(i / t.w))];

/** The height at a point, bilinear between cells (clamped at the grid's edge). */
export function heightAt(t: Terrain, lon: number, lat: number): number {
  const x = Math.min(t.w - 1, Math.max(0, xOf(t, lon)));
  const y = Math.min(t.h - 1, Math.max(0, yOf(t, lat)));
  const ix = Math.min(t.w - 2, Math.floor(x));
  const iy = Math.min(t.h - 2, Math.floor(y));
  const tx = x - ix;
  const ty = y - iy;
  const z = (a: number, b: number) => t.z[b * t.w + a]!;
  return (z(ix, iy) * (1 - tx) + z(ix + 1, iy) * tx) * (1 - ty) + (z(ix, iy + 1) * (1 - tx) + z(ix + 1, iy + 1) * tx) * ty;
}

/** The slope at the cell under a point, degrees. */
export function slopeAt(t: Terrain, lon: number, lat: number): number {
  const x = Math.min(t.w - 1, Math.max(0, Math.round(xOf(t, lon))));
  const y = Math.min(t.h - 1, Math.max(0, Math.round(yOf(t, lat))));
  return t.slope[y * t.w + x]!;
}
