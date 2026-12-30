import { describe, expect, it } from 'vitest';
import type { Base } from './bases.ts';
import { type NamedPlace, type PlaceKind, bottomName, descentStart, nameNear, nameNearLine } from './facts.ts';
import { lengthM } from './geometry.ts';
import type { LonLat } from './types.ts';

/** A point `m` metres north of 50°N 19°E. */
const northBy = (m: number) => ({ lat: 50 + m / 111_320, lon: 19 });
const place = (name: string, kind: PlaceKind, m: number): NamedPlace => ({ name, kind, ...northBy(m) });
const top = northBy(0);
/** A point `south` metres south and `east` metres east of 50°N 19°E. */
const offset = (south: number, east: number) => ({ lat: 50 - south / 111_320, lon: 19 + east / (111_320 * Math.cos((50 * Math.PI) / 180)) });
const placeAt = (name: string, kind: PlaceKind, south: number, east: number): NamedPlace => ({ name, kind, ...offset(south, east) });
/** A descent from 50°N 19°E straight south for `m` metres, a point every 100 m. */
const southFor = (m: number): LonLat[] => Array.from({ length: m / 100 + 1 }, (_, k) => [offset(k * 100, 0).lon, offset(k * 100, 0).lat]);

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

  it('never names a top after a settlement (#426)', () => {
    expect(nameNear(top, [place('Example Village', 'village', 10)], 500)).toBeNull();
  });
});

describe('descentStart (#426)', () => {
  it('is the descent’s first metres: its points that far down, the last cut where the span ends', () => {
    const start = descentStart(southFor(1000), 250);
    expect(start).toHaveLength(4);
    expect(lengthM(start.map((p) => [p.lon, p.lat]))).toBeCloseTo(250, 0);
    expect(start[0]).toEqual(offset(0, 0));
  });

  it('is the whole descent when it’s shorter than the span', () => {
    expect(descentStart(southFor(200), 300)).toHaveLength(3);
  });
});

describe('nameNearLine: a top named from its descent’s first metres (#426)', () => {
  const span = descentStart(southFor(1500), 300);

  it('takes a peak near any point of the first 300 m before a hut at the very first one', () => {
    // 690 m east of the point 200 m down: 718 m from the first point, so the first point alone sees only the hut
    const places = [placeAt('Example Hut', 'hut', 0, 0), placeAt('Example Peak', 'peak', 200, 690)];
    expect(nameNear(offset(0, 0), places, 700)).toBe('Example Hut');
    expect(nameNearLine(span, places, 700)).toBe('Example Peak');
  });

  it('doesn’t look further down the descent than the span', () => {
    // 671 m from the point 400 m down, 761 m from the span's end at 300 m
    const places = [placeAt('Example Peak', 'peak', 1000, 300)];
    expect(nameNearLine(descentStart(southFor(1500), 500), places, 700)).toBe('Example Peak');
    expect(nameNearLine(span, places, 700)).toBeNull();
  });

  it('keeps the kinds’ order: a lift top near the first point, a peak near the span’s end, the peak', () => {
    expect(nameNearLine(span, [placeAt('top of Example Chair', 'lift', 0, 10), placeAt('Example Peak', 'peak', 300, 650)], 700)).toBe('Example Peak');
  });
});

describe('bottomName (#426)', () => {
  const car = (name: string | null, south: number) => ({ name, ...offset(south, 0), cell: 0 });
  const split: Pick<Base, 'lat' | 'lon' | 'mode' | 'places'> = { mode: 'split', ...offset(0, 0), places: [car(null, 0), car('Example car park', 50), car('Example Other car park', 100)] };
  const lift: Pick<Base, 'lat' | 'lon' | 'mode' | 'places'> = { mode: 'lift', ...offset(0, 0), places: [car('Example Chair', 0), car('Example Drag', 50)] };

  it('is the nearest settlement or hut within 1.5 km of the base, before the car park’s name', () => {
    expect(bottomName(split, [placeAt('Example Village', 'village', 1000, 0)], 1500)).toBe('Example Village');
    expect(bottomName(split, [placeAt('Example Village', 'village', 1000, 0), placeAt('Example Hut', 'hut', 600, 0)], 1500)).toBe('Example Hut');
  });

  it('is the first named car park in the base’s own order without a place near, never a peak or a lift top', () => {
    const others = [placeAt('Example Village', 'village', 1600, 0), placeAt('Example Peak', 'peak', 100, 0), placeAt('top of Example Chair', 'lift', 100, 0)];
    expect(bottomName(split, others, 1500)).toBe('Example car park');
    expect(bottomName({ ...split, places: [car(null, 0)] }, others, 1500)).toBeNull();
  });

  it('never names a lift loop’s bottom after its lifts: a settlement or hut, else none', () => {
    expect(bottomName(lift, [], 1500)).toBeNull();
    expect(bottomName(lift, [placeAt('Example Village', 'village', 400, 0)], 1500)).toBe('Example Village');
  });
});
