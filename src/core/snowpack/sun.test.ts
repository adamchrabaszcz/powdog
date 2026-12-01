import { describe, expect, it } from 'vitest';
import { sunOnSlope, sunPosition, sunWarmingC } from './sun.ts';

// The sun on a slope (#68): position from place and time, how squarely it hits each exposure.

const at = (iso: string) => Date.parse(iso);
// Near Czarna Góra; solar noon there is about 11:00 UTC.
const LAT = 50.25;
const LON = 16.8;

describe('sunPosition', () => {
  it('at the winter solstice noon: low in the south, about 16° up', () => {
    const sun = sunPosition(at('2026-12-21T10:56:00Z'), LAT, LON);
    expect(sun.elevationDeg).toBeCloseTo(90 - LAT - 23.44, 0);
    expect(sun.azimuthDeg).toBeGreaterThan(178);
    expect(sun.azimuthDeg).toBeLessThan(182);
  });

  it('at the March equinox noon: 90° minus the latitude', () => {
    expect(sunPosition(at('2026-03-20T11:00:00Z'), LAT, LON).elevationDeg).toBeCloseTo(90 - LAT, 0);
  });

  it('is below the horizon at night and rises in the south-east in winter', () => {
    expect(sunPosition(at('2026-12-21T22:00:00Z'), LAT, LON).elevationDeg).toBeLessThan(0);
    const morning = sunPosition(at('2026-12-21T07:30:00Z'), LAT, LON);
    expect(morning.azimuthDeg).toBeGreaterThan(115);
    expect(morning.azimuthDeg).toBeLessThan(140);
  });
});

describe('sunOnSlope', () => {
  const noon = sunPosition(at('2026-12-21T10:56:00Z'), LAT, LON);

  it('in midwinter a south slope gets most, flat ground some, a north slope none', () => {
    const s = sunOnSlope(noon, 'S', 30);
    const flat = sunOnSlope(noon, 'flat', 30);
    expect(s).toBeCloseTo(0.72, 1);
    expect(flat).toBeCloseTo(0.28, 1);
    expect(sunOnSlope(noon, 'N', 30)).toBe(0);
    expect(sunOnSlope(noon, 'NE', 30)).toBe(0);
  });

  it('the morning sun reaches an east slope before a west one', () => {
    const morning = sunPosition(at('2026-12-21T08:30:00Z'), LAT, LON);
    expect(sunOnSlope(morning, 'E', 30)).toBeGreaterThan(sunOnSlope(morning, 'W', 30));
  });

  it('by March the sun reaches a north slope too', () => {
    const march = sunPosition(at('2026-03-20T11:00:00Z'), LAT, LON);
    expect(sunOnSlope(march, 'N', 30)).toBeGreaterThan(0.1);
    expect(sunOnSlope(march, 'S', 30)).toBeGreaterThan(0.9);
  });

  it('is nothing at night, on any slope', () => {
    const night = sunPosition(at('2026-12-21T22:00:00Z'), LAT, LON);
    expect(sunOnSlope(night, 'S', 30)).toBe(0);
    expect(sunOnSlope(night, 'flat', 30)).toBe(0);
  });
});

describe('sunWarmingC', () => {
  it('scales with clear sky: full sun, half cloud, overcast', () => {
    expect(sunWarmingC(0.72, 0, 5)).toBeCloseTo(3.6, 1);
    expect(sunWarmingC(0.72, 50, 5)).toBeCloseTo(1.8, 1);
    expect(sunWarmingC(0.72, 100, 5)).toBe(0);
  });
});
