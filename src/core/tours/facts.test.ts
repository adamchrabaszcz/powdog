import { describe, expect, it } from 'vitest';
import { type NamedPlace, type PlaceKind, nameNear } from './facts.ts';

/** A point `m` metres north of 50°N 19°E. */
const northBy = (m: number) => ({ lat: 50 + m / 111_320, lon: 19 });
const place = (name: string, kind: PlaceKind, m: number): NamedPlace => ({ name, kind, ...northBy(m) });
const top = northBy(0);

describe('nameNear (#345)', () => {
  it('names a top after a peak before a nearer lift top', () => {
    expect(nameNear(top, [place('top of Example Chair', 'lift', 20), place('Example Peak', 'peak', 400)], 500)).toBe('Example Peak');
  });

  it('names a top after a hut before a nearer lift top', () => {
    expect(nameNear(top, [place('top of Example Chair', 'lift', 20), place('Example Hut', 'hut', 300)], 500)).toBe('Example Hut');
  });

  it('names a top after a peak before a nearer hut', () => {
    expect(nameNear(top, [place('Example Hut', 'hut', 10), place('Example Peak', 'peak', 450)], 500)).toBe('Example Peak');
  });

  it('takes the nearest of the best kind there is, a lift top when that is all', () => {
    expect(nameNear(top, [place('Example Far Peak', 'peak', 400), place('Example Near Peak', 'peak', 100)], 500)).toBe('Example Near Peak');
    expect(nameNear(top, [place('top of Example Chair', 'lift', 100)], 500)).toBe('top of Example Chair');
  });

  it('gives no name without a place within the distance: a peak farther off doesn’t beat a lift top near', () => {
    expect(nameNear(top, [place('Example Peak', 'peak', 600)], 500)).toBeNull();
    expect(nameNear(top, [place('Example Peak', 'peak', 600), place('top of Example Chair', 'lift', 100)], 500)).toBe('top of Example Chair');
  });
});
