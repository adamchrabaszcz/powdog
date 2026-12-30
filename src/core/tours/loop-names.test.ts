import { describe, expect, it } from 'vitest';
import { descentSide, loopName, numberedNames } from './loop-names.ts';
import type { LonLat } from './types.ts';

/** A descent from 50°N 19°E to a point `north` and `east` metres away. */
const toward = (north: number, east: number): LonLat[] => [
  [19, 50],
  [19 + east / (111_320 * Math.cos((50 * Math.PI) / 180)), 50 + north / 111_320],
];

describe('descentSide (#384)', () => {
  it('gives the side a descent goes down, from its first point to its last', () => {
    expect(descentSide(toward(1000, 0))).toBe('N');
    expect(descentSide(toward(0, 1000))).toBe('E');
    expect(descentSide(toward(-1000, 0))).toBe('S');
    expect(descentSide(toward(0, -1000))).toBe('W');
  });

  it('takes the nearest of the four for a descent between them', () => {
    // 30° east of north is nearer north, 60° nearer east; 200° nearer south, 250° nearer west
    const at = (deg: number) => toward(1000 * Math.cos((deg * Math.PI) / 180), 1000 * Math.sin((deg * Math.PI) / 180));
    expect(descentSide(at(30))).toBe('N');
    expect(descentSide(at(60))).toBe('E');
    expect(descentSide(at(200))).toBe('S');
    expect(descentSide(at(250))).toBe('W');
    expect(descentSide(at(340))).toBe('N');
  });

  it('reads only the ends: a descent bending on its way down goes the side its end lies', () => {
    const [a, b] = toward(-1000, 100);
    expect(descentSide([a!, [a![0] + 0.02, a![1]], b!])).toBe('S');
  });
});

describe('loopName (#384, #426)', () => {
  it('is the top’s name and the side, or its height without a name, where there’s no bottom', () => {
    expect(loopName({ name: 'Example Peak', ele: 1362 }, null, 'N')).toBe('Example Peak N');
    expect(loopName({ name: null, ele: 1362 }, null, 'N')).toBe('1362 m N');
  });

  it('puts the bottom between the top and the side, after an en dash', () => {
    expect(loopName({ name: 'Example Peak', ele: 1362 }, 'Example Village', 'W')).toBe('Example Peak – Example Village W');
    expect(loopName({ name: null, ele: 1362 }, 'Example Village', 'W')).toBe('1362 m – Example Village W');
  });
});

describe('numberedNames (#384, #426)', () => {
  it('numbers every loop sharing a name by where its descent starts, the westernmost 1', () => {
    const names = numberedNames([
      { name: 'Example Peak N', at: [19.02, 50] },
      { name: 'Example Peak S', at: [19.0, 50] },
      { name: 'Example Peak N', at: [19.01, 50] },
    ]);
    expect(names).toEqual(['Example Peak N 2', 'Example Peak S', 'Example Peak N 1']);
  });

  it('numbers by position only, never by runs: swapped runs or another order keep each loop’s number', () => {
    const loops = [
      { name: 'Example Peak N', at: [19.02, 50] as LonLat, runs: 300 },
      { name: 'Example Peak N', at: [19.01, 50] as LonLat, runs: 100 },
    ];
    expect(numberedNames(loops)).toEqual(['Example Peak N 2', 'Example Peak N 1']);
    const swapped = loops.map((l, k) => ({ ...l, runs: loops[1 - k]!.runs }));
    expect(numberedNames(swapped)).toEqual(['Example Peak N 2', 'Example Peak N 1']);
    expect(numberedNames([...loops].reverse())).toEqual(['Example Peak N 1', 'Example Peak N 2']);
  });

  it('leaves names alone where none is shared', () => {
    expect(numberedNames([{ name: 'Example Peak N', at: [19, 50] }, { name: '1362 m E', at: [19, 50] }])).toEqual(['Example Peak N', '1362 m E']);
  });

  it('numbers a tie north to south, then in the loops’ order', () => {
    expect(numberedNames([{ name: 'Example Peak N', at: [19, 50] }, { name: 'Example Peak N', at: [19, 50.01] }])).toEqual(['Example Peak N 2', 'Example Peak N 1']);
    expect(numberedNames([{ name: 'Example Peak N', at: [19, 50] }, { name: 'Example Peak N', at: [19, 50] }])).toEqual(['Example Peak N 1', 'Example Peak N 2']);
  });
});
