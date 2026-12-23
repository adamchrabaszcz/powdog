import { describe, expect, it } from 'vitest';
import { pisteEnds, pisteExposure, terrainExposure, terrainGrid } from './exposure.ts';
import { DEFAULT_SPOT_VERIFY } from './settings.ts';
import type { PisteWay } from './overpass.ts';

const top = { lat: 47.0, lon: 11.0 };
// Made-up pistes: a long one running north, a short one east, drawn either way round.
const north: PisteWay = { ref: 'way/1', line: [top, { lat: 47.02, lon: 11.0 }] };
const east: PisteWay = { ref: 'way/2', line: [{ lat: 47.0, lon: 11.005 }, top] };

describe('a lift spot’s sides from its pistes (#273)', () => {
  it('faces each piste down from its higher end to its lower, by length', () => {
    expect(pisteEnds([north, east])).toEqual([top, { lat: 47.02, lon: 11.0 }, { lat: 47.0, lon: 11.005 }, top]);
    // North drops 2200 → 1600; east's first point is the lower: it faces east, but too short to count.
    const f = pisteExposure([north, east], [2200, 1600, 2000, 2200], DEFAULT_SPOT_VERIFY);
    expect(f).toMatchObject({ field: 'exposure', sourced: true, value: ['N'], osm: true });
    expect(pisteExposure([north, east], [2200, 1600, 2000, 2200], { ...DEFAULT_SPOT_VERIFY, pisteMinShare: 0.1 })).toMatchObject({ value: ['N', 'E'] });
  });

  it('leaves it to verify without pistes or their heights', () => {
    expect(pisteExposure([], [], DEFAULT_SPOT_VERIFY).sourced).toBe(false);
    expect(pisteExposure([north], [null, 1600], DEFAULT_SPOT_VERIFY).sourced).toBe(false);
  });
});

describe('a touring spot’s sides from the terrain (#273)', () => {
  const grid = terrainGrid(top, DEFAULT_SPOT_VERIFY);
  // The top, then 8 bearings × 3 distances (300, 600, 1000 m).
  const heights = (drop: (side: number, m: number) => number) => [2000, ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [300, 600, 1000].map((m) => 2000 - drop(i, m)))];

  it('asks one grid: the top and 8 bearings at each distance', () => {
    expect(grid).toHaveLength(25);
    expect(grid[0]).toEqual(top);
    expect(grid[1]!.lat).toBeGreaterThan(top.lat);
  });

  it('counts a side whose mean slope is steep enough', () => {
    // North (0) and south-west (5) fall at ~27°, the rest at ~6°.
    const f = terrainExposure(heights((i, m) => (i === 0 || i === 5 ? m / 2 : m / 10)), DEFAULT_SPOT_VERIFY);
    expect(f).toMatchObject({ sourced: true, value: ['N', 'SW'], source: 'https://api.open-meteo.com/v1/elevation' });
  });

  it('is flat when no side is steep enough, and to verify without heights', () => {
    expect(terrainExposure(heights((_, m) => m / 10), DEFAULT_SPOT_VERIFY)).toMatchObject({ value: ['flat'] });
    expect(terrainExposure([null], DEFAULT_SPOT_VERIFY).sourced).toBe(false);
    expect(terrainExposure([2000, 1900], DEFAULT_SPOT_VERIFY).sourced).toBe(false);
  });
});
