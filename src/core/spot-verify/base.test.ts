import { describe, expect, it } from 'vitest';
import { baseCandidates, verifyBase } from './base.ts';
import { DEFAULT_SPOT_VERIFY } from './settings.ts';
import type { BaseCandidate } from './overpass.ts';
import { topToCompare } from './top.ts';

const top = { lat: 49.5, lon: 19.3 };
// Made-up places north of the top: 1.1, 2.2 and 11 km away.
const near: BaseCandidate = { ref: 'node/1', kind: 'parking', name: 'Shoulder car park', lat: 49.51, lon: 19.3 };
const valley: BaseCandidate = { ref: 'node/2', kind: 'village', name: 'Example Village', lat: 49.52, lon: 19.3 };
const far: BaseCandidate = { ref: 'node/3', kind: 'town', name: 'Far Town', lat: 49.6, lon: 19.3 };

describe('a touring base (#273)', () => {
  it('lists the candidates within the distance, nearest first', () => {
    expect(baseCandidates([far, valley, near], top, DEFAULT_SPOT_VERIFY).map((c) => c.ref)).toEqual(['node/1', 'node/2']);
  });

  it('takes the nearest far enough below the top, its height rounded, linked on OpenStreetMap', () => {
    expect(verifyBase([near, valley], [1250, 640.6], top, 1300, DEFAULT_SPOT_VERIFY)).toMatchObject({
      field: 'baseElevationM',
      sourced: true,
      value: 641,
      source: 'https://www.openstreetmap.org/node/2',
      osm: true,
    });
  });

  it('is checked against the top the run writes, the height at the point, not the model’s (#412)', () => {
    // The model's top is 1300 m, the point 1250 m: a car park at 1200 m is only 50 m below the top that is written.
    expect(verifyBase([near], [1200], top, 1300, DEFAULT_SPOT_VERIFY).sourced).toBe(true);
    expect(verifyBase([near], [1200], top, topToCompare(1249.6, 1300), DEFAULT_SPOT_VERIFY).sourced).toBe(false);
    expect(verifyBase([near], [1200], top, topToCompare(null, 1300), DEFAULT_SPOT_VERIFY).sourced).toBe(true);
  });

  it('leaves it to verify when none is below the top, or has no height', () => {
    expect(verifyBase([near], [1250], top, 1300, DEFAULT_SPOT_VERIFY).sourced).toBe(false);
    expect(verifyBase([valley], [null], top, 1300, DEFAULT_SPOT_VERIFY).sourced).toBe(false);
    expect(verifyBase([], [], top, 1300, DEFAULT_SPOT_VERIFY).sourced).toBe(false);
  });
});
