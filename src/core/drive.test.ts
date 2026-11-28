import { describe, expect, it } from 'vitest';
import { distanceKm, driveHours, parseHomeBase } from './drive.ts';
import { DEFAULT_SCORING } from './scoring/index.ts';

// A made-up home base (AGENTS.md: no personal data in tests).
const home = { lat: 49, lon: 18 };

describe('parseHomeBase (#43)', () => {
  it('takes numeric lat and lon', () => {
    expect(parseHomeBase({ lat: 49, lon: 18, note: 'ignored' })).toEqual({ lat: 49, lon: 18 });
  });

  it.each([null, 'home', {}, { lat: '49', lon: 18 }, { lat: 49 }, { lat: 95, lon: 18 }, { lat: 49, lon: 200 }])('rejects %j', (json) => {
    expect(parseHomeBase(json)).toBeNull();
  });
});

describe('drive estimate (#43)', () => {
  it('measures the straight-line distance: one degree of latitude is about 111 km', () => {
    expect(distanceKm(home, { lat: 50, lon: 18 })).toBeCloseTo(111.2, 0);
  });

  it('turns it into hours with the road factor and average speed, rounded to half hours', () => {
    // 111.2 km × 1.3 ÷ 65 km/h = 2.2 h → 2; twice as far, 4.4 h → 4.5.
    expect(driveHours(home, { lat: 50, lon: 18 }, DEFAULT_SCORING)).toBe(2);
    expect(driveHours(home, { lat: 51, lon: 18 }, DEFAULT_SCORING)).toBe(4.5);
    expect(driveHours(home, home, DEFAULT_SCORING)).toBe(0);
  });
});
