import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { areaBox } from '../core/tours/grid.ts';
import { OSM_DATE, SPOT, fakeFetch, overpassAnswer } from './tours.fixture.ts';
import { DEFAULT_RETRY, OverpassUnavailable, TriesUsedUp, fetchOverpass, fetchTile, fetchToursInputs, retrying, tileName } from './tours-fetch.ts';

// `tours-fetch.ts` (#337, ADR 0024) on a `fetch` that serves the made-up valley: no network, no real waiting.

const cache = () => mkdtempSync(`${tmpdir()}/tours-cache-`);
const BOX = areaBox(SPOT.lat, SPOT.lon, 1);
const ok = { status: 200, body: overpassAnswer() };

describe('tileName', () => {
  it('names the 1° tile by its south-west corner, as Copernicus does', () => {
    expect(tileName({ lat: 49, lon: 19 })).toBe('Copernicus_DSM_COG_10_N49_00_E019_00_DEM');
    expect(tileName({ lat: 5, lon: -7 })).toBe('Copernicus_DSM_COG_10_N05_00_W007_00_DEM');
    expect(tileName({ lat: -1, lon: 100 })).toBe('Copernicus_DSM_COG_10_S01_00_E100_00_DEM');
  });
});

describe('retrying', () => {
  it('waits 10 s, then doubles, and gives up after the fifth try with the last reason, its own error', async () => {
    const waits: number[] = [];
    let tries = 0;
    const attempt = async () => {
      tries++;
      return { again: 'HTTP 503' };
    };
    const got = retrying('Overpass', { sleep: async (ms) => void waits.push(ms) }, attempt);
    await expect(got).rejects.toThrow('Overpass: HTTP 503, 5 tries');
    await expect(got).rejects.toBeInstanceOf(TriesUsedUp);
    expect(tries).toBe(DEFAULT_RETRY.tries);
    expect(waits).toEqual([10_000, 20_000, 40_000, 80_000]);
  });

  it('returns the value of the first try that has one', async () => {
    let tries = 0;
    const value = await retrying('x', { sleep: async () => {} }, async () => (++tries < 3 ? { again: 'busy' } : { value: tries }));
    expect(value).toBe(3);
  });
});

describe('fetchOverpass', () => {
  it('reads the elements and the data’s date, as the generic client', async () => {
    const f = fakeFetch({ overpass: [ok] });
    const got = await fetchOverpass(BOX, f.env(cache()));
    expect(got.osmDate).toBe(OSM_DATE);
    expect(got.elements.length).toBe(overpassAnswer().elements.length);
    expect(f.asked).toEqual(['https://overpass-api.de/api/interpreter']);
  });

  it('tries again on 429, 502, 503, 504 and on its own "ran out of time" remark, then succeeds', async () => {
    const f = fakeFetch({ overpass: [{ status: 429 }, { status: 502 }, { status: 503 }, { status: 504 }, { status: 200, body: { ...overpassAnswer(), remark: 'runtime error: Query timed out' } }, ok] });
    const got = await fetchOverpass(BOX, { ...f.env(cache()), retry: { ...DEFAULT_RETRY, tries: 6 } });
    expect(got.osmDate).toBe(OSM_DATE);
    expect(f.waits).toEqual([10_000, 20_000, 40_000, 80_000, 160_000]);
  });

  it('gives up after five tries, naming the status, as Overpass being unavailable', async () => {
    const f = fakeFetch({ overpass: [{ status: 503 }] });
    const got = fetchOverpass(BOX, f.env(cache()));
    await expect(got).rejects.toThrow('Overpass: HTTP 503, 5 tries');
    await expect(got).rejects.toBeInstanceOf(OverpassUnavailable);
    expect(f.asked).toHaveLength(5);
  });

  it('does not try again on an error that waiting won’t mend, nor call it Overpass being unavailable', async () => {
    const f = fakeFetch({ overpass: [{ status: 400 }] });
    const got = fetchOverpass(BOX, f.env(cache()));
    await expect(got).rejects.toThrow('Overpass: HTTP 400');
    await expect(got).rejects.not.toBeInstanceOf(OverpassUnavailable);
    expect(f.asked).toHaveLength(1);
    expect(f.waits).toEqual([]);
  });

  it('refuses an answer with no data date, or without elements, and neither is Overpass being unavailable', async () => {
    const noDate = fetchOverpass(BOX, fakeFetch({ overpass: [{ status: 200, body: { elements: [] } }] }).env(cache()));
    await expect(noDate).rejects.toThrow('Overpass: no date for the data');
    await expect(noDate).rejects.not.toBeInstanceOf(OverpassUnavailable);
    const noElements = fetchOverpass(BOX, fakeFetch({ overpass: [{ status: 200, body: { remark: 'x' } }] }).env(cache()));
    await expect(noElements).rejects.toThrow('Overpass: an answer without elements');
    await expect(noElements).rejects.not.toBeInstanceOf(OverpassUnavailable);
  });
});

describe('fetchTile', () => {
  it('downloads a tile once and reads it from the cache folder after', async () => {
    const f = fakeFetch({ overpass: [ok] });
    const dir = cache();
    const name = tileName({ lat: 50, lon: 15 });
    const first = await fetchTile(name, f.env(dir));
    const second = await fetchTile(name, f.env(dir));
    expect(second.length).toBe(first.length);
    expect(f.asked).toEqual([`https://copernicus-dem-30m.s3.amazonaws.com/${name}/${name}.tif`]);
    expect(readdirSync(dir)).toEqual([`${name}.tif`]);
  });

  it('names a missing tile and leaves nothing in the cache', async () => {
    const f = fakeFetch({ overpass: [ok], tile: 404 });
    const dir = cache();
    await expect(fetchTile('Copernicus_DSM_COG_10_N50_00_E015_00_DEM', f.env(dir))).rejects.toThrow('tile Copernicus_DSM_COG_10_N50_00_E015_00_DEM: HTTP 404');
    expect(readdirSync(dir)).toEqual([]);
  });

  it('a tile server busy through its tries is no Overpass failure', async () => {
    const f = fakeFetch({ overpass: [ok], tile: 503 });
    const got = fetchTile('Copernicus_DSM_COG_10_N50_00_E015_00_DEM', { ...f.env(cache()), retry: { ...DEFAULT_RETRY, tries: 2, firstWaitMs: 1 } });
    await expect(got).rejects.toThrow('tile Copernicus_DSM_COG_10_N50_00_E015_00_DEM: HTTP 503, 2 tries');
    await expect(got).rejects.not.toBeInstanceOf(OverpassUnavailable);
  });
});

describe('fetchToursInputs', () => {
  it('gives the area, the heights over it, the elements and the date', async () => {
    const f = fakeFetch({ overpass: [ok] });
    const got = await fetchToursInputs(SPOT, f.env(cache()), 1);
    expect(got.box).toEqual(BOX);
    expect(got.osmDate).toBe(OSM_DATE);
    expect(got.raster.w).toBeGreaterThan(30);
    expect(got.raster.data.every((z) => z >= 800)).toBe(true);
    expect(got.elements.length).toBeGreaterThan(0);
  });
});
