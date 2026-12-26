// Made-up inputs for the tours commands' tests (#337): the core's synthetic valley as a GeoTIFF tile and as an
// Overpass answer, and a `fetch` that serves them (or fails the way Overpass and the tile server do), so nothing
// goes near the network. Every name is made up.

import { syntheticElements, syntheticRaster } from '../core/tours/synthetic.fixture.ts';
import type { Spot } from '../core/spots.ts';
import type { Raster } from '../core/tours/types.ts';
import type { FetchEnv } from './tours-fetch.ts';

/** The valley's middle: a point 1 km around it lies inside the synthetic tile (which is about 2.4 × 3 km). */
export const SPOT: Spot = {
  id: 'example-valley',
  name: 'Example Valley',
  country: 'CZ',
  range: 'Example Mountains',
  lat: 50.086,
  lon: 15.5167,
  topElevationM: 1700,
  baseElevationM: 800,
  lifts: true,
  avalanche: { feed: 'CZ', region: 'CZ-01' },
  dogs: 'unknown',
  ground: 'mixed',
  exposure: ['S'],
  webcams: [],
};

const TAGS = 10;
const IFD = 8;
const AFTER_IFD = IFD + 2 + TAGS * 12 + 4;

/** A classic little-endian TIFF with one uncompressed float32 strip and its georeference, as `readGeoTiff` reads it. */
export function geoTiff(r: Raster): Uint8Array<ArrayBuffer> {
  const dataAt = AFTER_IFD + 24 + 48;
  const out = new Uint8Array(dataAt + r.w * r.h * 4);
  const v = new DataView(out.buffer);
  out.set([0x49, 0x49, 42, 0]);
  v.setUint32(4, IFD, true);
  v.setUint16(IFD, TAGS, true);
  // tag, type (3 short, 4 long, 12 double), count, value or offset
  const tags: [number, number, number, number][] = [
    [256, 4, 1, r.w],
    [257, 4, 1, r.h],
    [258, 3, 1, 32],
    [259, 3, 1, 1],
    [273, 4, 1, dataAt],
    [278, 4, 1, r.h],
    [279, 4, 1, r.w * r.h * 4],
    [339, 3, 1, 3],
    [33550, 12, 3, AFTER_IFD],
    [33922, 12, 6, AFTER_IFD + 24],
  ];
  tags.forEach(([tag, type, count, value], i) => {
    const at = IFD + 2 + i * 12;
    v.setUint16(at, tag, true);
    v.setUint16(at + 2, type, true);
    v.setUint32(at + 4, count, true);
    if (type === 3) v.setUint16(at + 8, value, true);
    else v.setUint32(at + 8, value, true);
  });
  [r.dlon, r.dlat, 0].forEach((x, i) => v.setFloat64(AFTER_IFD + i * 8, x, true));
  [0, 0, 0, r.lon0, r.lat0, 0].forEach((x, i) => v.setFloat64(AFTER_IFD + 24 + i * 8, x, true));
  for (let i = 0; i < r.w * r.h; i++) v.setFloat32(dataAt + i * 4, r.data[i]!, true);
  return out;
}

export const OSM_DATE = '2026-12-20T08:00:00Z';

/** Overpass's answer for the valley: its car park, road, track, peak and lift. */
export const overpassAnswer = () => ({ osm3s: { timestamp_osm_base: OSM_DATE }, elements: syntheticElements({ lift: true }) });

export interface Served {
  /** Overpass's replies in turn (the last one repeats): a status with a JSON body. */
  overpass: { status: number; body?: unknown }[];
  /** The tile server's status. */
  tile?: number;
}

/** A `fetch` that serves the valley's tile and Overpass's replies, and the addresses it was asked. */
export function fakeFetch(served: Served): { fetch: typeof fetch; asked: string[]; waits: number[]; env: (cacheDir: string) => FetchEnv } {
  const tile = geoTiff(syntheticRaster());
  const asked: string[] = [];
  const waits: number[] = [];
  let calls = 0;
  const fake = async (input: RequestInfo | URL): Promise<Response> => {
    const url = String(input);
    asked.push(url);
    if (url.includes('overpass')) {
      const reply = served.overpass[Math.min(calls++, served.overpass.length - 1)]!;
      return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
    }
    return new Response(served.tile && served.tile !== 200 ? null : tile, { status: served.tile ?? 200 });
  };
  return {
    fetch: fake as typeof fetch,
    asked,
    waits,
    env: (cacheDir) => ({ fetch: fake as typeof fetch, sleep: async (ms) => void waits.push(ms), inflate: (b) => b, cacheDir }),
  };
}
