import { describe, expect, it } from 'vitest';
import type { Position } from '../avalanche-region.ts';
import { coverShares, groundFrom, groundSamples, verifyGround } from './ground.ts';
import { type Cover, type CoverShape, COVERS } from './overpass.ts';
import { DEFAULT_SPOT_VERIFY } from './settings.ts';

const top = { lat: 47.0, lon: 11.0 };
/** A rectangle around the top, `w` degrees of longitude wide to the east, the circle's full height. */
const east = (cover: Cover, from: number, to: number): CoverShape => {
  const ring: Position[] = [[11 + from, 46.9], [11 + to, 46.9], [11 + to, 47.1], [11 + from, 47.1], [11 + from, 46.9]];
  return { ref: `way/${cover}`, cover, polygons: [[ring]] };
};
const shares = (over: Partial<Record<Cover, number>>) => ({ ...(Object.fromEntries(COVERS.map((c) => [c, 0])) as Record<Cover, number>), ...over });

describe('the ground from land cover (#273)', () => {
  it('samples a grid inside the circle', () => {
    const samples = groundSamples(top, DEFAULT_SPOT_VERIFY);
    // ~π · 10² points at 100 m in 1 km.
    expect(samples.length).toBeGreaterThan(300);
    expect(samples.length).toBeLessThan(330);
  });

  it('measures each kind’s share, a point under two counted once for the first kind', () => {
    const s = coverShares([east('grass', -1, 1), east('rock', 0, 1)], groundSamples(top, DEFAULT_SPOT_VERIFY));
    expect(s.rock).toBeGreaterThan(0.45);
    expect(s.rock).toBeLessThan(0.55);
    expect(s.rock + s.grass).toBeCloseTo(1, 5);
  });

  it('picks glacier, then rocky, then mixed, else grassy, at the set shares', () => {
    expect(groundFrom(shares({ glacier: 0.1, rock: 0.5 }), DEFAULT_SPOT_VERIFY)).toBe('glacier');
    expect(groundFrom(shares({ rock: 0.15, scrub: 0.5 }), DEFAULT_SPOT_VERIFY)).toBe('rocky');
    expect(groundFrom(shares({ scrub: 0.15 }), DEFAULT_SPOT_VERIFY)).toBe('mixed');
    expect(groundFrom(shares({ scrub: 0.1, grass: 0.2 }), DEFAULT_SPOT_VERIFY)).toBe('grassy');
    expect(groundFrom(shares({ piste: 0.3 }), DEFAULT_SPOT_VERIFY)).toBe('grassy');
  });

  it('leaves it to verify without any land cover', () => {
    expect(groundFrom(shares({}), DEFAULT_SPOT_VERIFY)).toBeNull();
    expect(verifyGround([], top, DEFAULT_SPOT_VERIFY)).toEqual({ field: 'ground', sourced: false, reason: 'no land cover on OpenStreetMap within 1 km of the top' });
    expect(verifyGround([east('scrub', -1, 1)], top, DEFAULT_SPOT_VERIFY)).toMatchObject({ sourced: true, value: 'mixed', osm: true });
  });
});
