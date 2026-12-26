import { describe, expect, it } from 'vitest';
import { besidePieces } from './beside.ts';
import { densify } from './geometry.ts';

// Lines at 50°N; 0.0001° of longitude is about 7.2 m, of latitude about 11 m.
const east = (fromLon: number, toLon: number, lat: number) => densify([[fromLon, lat], [toLon, lat]], 10);
const s = { withinM: 25, minM: 50 };

describe('besidePieces (#337, decision 6)', () => {
  it('marks the stretch that runs within 25 m of the ride-out for more than 50 m, and only that', () => {
    const out = east(15.5, 15.51, 50);
    // the way up: along the ride-out 15 m north of it for ~360 m, then up the slope away from it
    const up = [...east(15.505, 15.51, 50.000135), ...densify([[15.51, 50.000135], [15.51, 50.01]], 10).slice(1)];
    const pieces = besidePieces(up, out, s);
    expect(pieces.map((p) => p.beside)).toEqual([true, false]);
    expect(pieces[0]!.from).toBe(0);
    expect(pieces[1]!.from).toBe(pieces[0]!.to);
    expect(pieces.at(-1)!.to).toBe(up.length - 1);
  });

  it('leaves a short touch (under 50 m) and a line 40 m away unmarked', () => {
    const out = east(15.5, 15.51, 50);
    const crossing = densify([[15.505, 49.995], [15.505, 50.005]], 10); // crosses it: within 25 m for ~50 m only
    expect(besidePieces(crossing, out, { withinM: 25, minM: 60 }).every((p) => !p.beside)).toBe(true);
    const apart = east(15.5, 15.51, 50.00036); // 40 m north
    expect(besidePieces(apart, out, s)).toEqual([{ from: 0, to: apart.length - 1, beside: false }]);
  });

  it('is all one piece without a ride-out', () => {
    const up = east(15.5, 15.51, 50);
    expect(besidePieces(up, [], s)).toEqual([{ from: 0, to: up.length - 1, beside: false }]);
  });
});
