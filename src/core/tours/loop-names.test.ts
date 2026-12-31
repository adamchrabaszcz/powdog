import { describe, expect, it } from 'vitest';
import { type DescentSide, NAMES_VERSION, type NamedLoop, carriedNames, descentSide, loopName, numberedNames } from './loop-names.ts';
import { DEFAULT_TOURS as S } from './settings.ts';
import type { LonLat, Mode } from './types.ts';

/** A descent from 50°N 19°E to a point `north` and `east` metres away. */
const toward = (north: number, east: number): LonLat[] => [
  [19, 50],
  [19 + east / (111_320 * Math.cos((50 * Math.PI) / 180)), 50 + north / 111_320],
];

/** A loop to number: its name, where its descent starts, and the trail its ride-out follows (none by default). */
const loop = (name: string, lon: number, lat = 50, trail: string | null = null) => ({ name, at: [lon, lat] as LonLat, trail });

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

  it('ends with the stream its descent goes down, twin or not', () => {
    expect(loopName({ name: 'Example Peak', ele: 1362 }, 'Example Village', 'W', 'Example Creek')).toBe('Example Peak – Example Village W via Example Creek');
    expect(loopName({ name: 'Example Peak', ele: 1362 }, null, 'W', 'Example Creek')).toBe('Example Peak W via Example Creek');
  });
});

describe('numberedNames (#384, #426)', () => {
  it('numbers every loop sharing a name by where its descent starts, the westernmost 1', () => {
    const names = numberedNames([loop('Example Peak N', 19.02), loop('Example Peak S', 19.0), loop('Example Peak N', 19.01)]);
    expect(names).toEqual(['Example Peak N 2', 'Example Peak S', 'Example Peak N 1']);
  });

  it('numbers by position only, never by runs: swapped runs or another order keep each loop’s number', () => {
    const loops = [
      { ...loop('Example Peak N', 19.02), runs: 300 },
      { ...loop('Example Peak N', 19.01), runs: 100 },
    ];
    expect(numberedNames(loops)).toEqual(['Example Peak N 2', 'Example Peak N 1']);
    const swapped = loops.map((l, k) => ({ ...l, runs: loops[1 - k]!.runs }));
    expect(numberedNames(swapped)).toEqual(['Example Peak N 2', 'Example Peak N 1']);
    expect(numberedNames([...loops].reverse())).toEqual(['Example Peak N 1', 'Example Peak N 2']);
  });

  it('leaves names alone where none is shared', () => {
    expect(numberedNames([loop('Example Peak N', 19), loop('1362 m E', 19)])).toEqual(['Example Peak N', '1362 m E']);
  });

  it('numbers a tie north to south, then in the loops’ order', () => {
    expect(numberedNames([loop('Example Peak N', 19, 50), loop('Example Peak N', 19, 50.01)])).toEqual(['Example Peak N 2', 'Example Peak N 1']);
    expect(numberedNames([loop('Example Peak N', 19), loop('Example Peak N', 19)])).toEqual(['Example Peak N 1', 'Example Peak N 2']);
  });

  it('tells twins apart by the trail each one’s ride-out follows, with no numbers', () => {
    const twin = 'Example Peak N via Example Creek';
    expect(numberedNames([loop(twin, 19.02, 50, 'red trail'), loop(twin, 19.01, 50, 'blue trail')])).toEqual([`${twin} · red trail`, `${twin} · blue trail`]);
  });

  it('numbers twins on the same trail by position, from the name before the trail', () => {
    const twin = 'Example Peak N via Example Creek';
    expect(numberedNames([loop(twin, 19.02, 50, 'red trail'), loop(twin, 19.01, 50, 'red trail')])).toEqual([`${twin} 2`, `${twin} 1`]);
  });

  it('gives a twin on a trail its trail, and the other its bare name: no numbers once the names differ', () => {
    expect(numberedNames([loop('Example Peak N', 19.02, 50, 'red trail'), loop('Example Peak N', 19.01)])).toEqual(['Example Peak N · red trail', 'Example Peak N']);
  });

  it('never gives a loop whose name no other has its trail', () => {
    expect(numberedNames([loop('Example Peak N', 19.02, 50, 'red trail'), loop('Example Peak S', 19.01, 50, 'red trail')])).toEqual(['Example Peak N', 'Example Peak S']);
  });

  it('numbers within a mode: a split pair and a lift pair of one name are each 1 and 2, and a lone one of a mode no number (#457)', () => {
    const of = (mode: Mode, west: number) => ({ ...loop('Example Peak W', west), mode });
    expect(numberedNames([of('split', 19.01), of('lift', 19.03), of('split', 19.02), of('lift', 19.0)])).toEqual(['Example Peak W 1', 'Example Peak W 2', 'Example Peak W 2', 'Example Peak W 1']);
    expect(numberedNames([of('split', 19.01), of('lift', 19.0)])).toEqual(['Example Peak W', 'Example Peak W']);
  });
});

describe('NAMES_VERSION', () => {
  it('is 3 since names are numbered within a mode (#457; 2 since #447): the names reset once', () => {
    expect(NAMES_VERSION).toBe(3);
  });
});

describe('carriedNames (#443)', () => {
  const M_LON = 111_320 * Math.cos((50 * Math.PI) / 180);
  /** A straight descent southwards, `east` metres east of 19°E, from `fromM` to `toM` metres south of 50°N, a point every 50 m, as the model draws it. */
  const descent = (east: number, fromM = 0, toM = 1000): LonLat[] =>
    Array.from({ length: (toM - fromM) / 50 + 1 }, (_, k): LonLat => [19 + east / M_LON, 50 - (fromM + k * 50) / 111_320]);
  /** A loop of the live build, its line simplified as the names file keeps it: a straight one is its two ends. */
  const old = (name: string, line: LonLat[], mode: Mode = 'split', side: DescentSide = 'S'): NamedLoop => ({ mode, name, side, line: [line[0]!, line.at(-1)!] });
  const fresh = (name: string, line: LonLat[], runs = 100, mode: Mode = 'split') => ({ mode, line, runs, name });
  const last = (...loops: NamedLoop[]) => ({ version: NAMES_VERSION, loops });
  const carry = (loops: Parameters<typeof carriedNames>[0], from: ReturnType<typeof last> | null) => carriedNames(loops, from, S.loops).map((n) => n.name);

  it('gives a loop whose line comes back its old name, and one that matches none its rule name', () => {
    const names = carry([fresh('Example Peak S', descent(40)), fresh('Example Ridge S', descent(1000))], last(old('Example Peak – Example Hut S', descent(0))));
    expect(names).toEqual(['Example Peak – Example Hut S', 'Example Ridge S']);
  });

  it('gives a contested old name to the busier loop, whatever their order; the other keeps its rule name', () => {
    const quiet = fresh('Example Peak S 1', descent(0), 100);
    const busy = fresh('Example Peak S 2', descent(60), 300);
    const from = last(old('Example Peak – Example Hut S', descent(30)));
    expect(carry([quiet, busy], from)).toEqual(['Example Peak S 1', 'Example Peak – Example Hut S']);
    expect(carry([busy, quiet], from)).toEqual(['Example Peak – Example Hut S', 'Example Peak S 1']);
  });

  it('never carries a name to a loop of the other mode', () => {
    expect(carry([fresh('Example Peak S', descent(0), 100, 'lift')], last(old('Example Peak – Example Hut S', descent(0))))).toEqual(['Example Peak S']);
  });

  it('counts names taken within a mode only: a new lift loop keeps "W 1" beside a carried split "W 1", and both old "W 1"s carry (#457)', () => {
    // the split pair's lines come back; the lift pair's don't, so they're named by the rules
    const from = last(old('Example Peak W 1', descent(0)), old('Example Peak W 2', descent(2000)), old('Example Peak W 1', descent(4000), 'lift'), old('Example Peak W 2', descent(6000), 'lift'));
    const names = carry(
      [
        fresh('Example Peak W 1', descent(0)),
        fresh('Example Peak W 2', descent(2000)),
        { ...fresh('Example Peak W 1', descent(9000), 100, 'lift'), stem: 'Example Peak W' },
        { ...fresh('Example Peak W 2', descent(11000), 100, 'lift'), stem: 'Example Peak W' },
      ],
      from,
    );
    expect(names).toEqual(['Example Peak W 1', 'Example Peak W 2', 'Example Peak W 1', 'Example Peak W 2']);
    // a lift loop whose line comes back carries its "W 1" though a split loop carried a "W 1" too
    expect(carry([fresh('Example Peak W 1', descent(0)), { ...fresh('Example Peak W 1', descent(4000), 100, 'lift'), stem: 'Example Peak W' }], from)).toEqual(['Example Peak W 1', 'Example Peak W 1']);
  });

  it('matches by length both ways: a short spur from a long loop’s top takes no name, nor a long loop a spur’s', () => {
    // the long old line is only its two ends, one of them at the spur's top: half its points, a fifth of its length
    expect(carry([fresh('Example Peak S', descent(0, 0, 300))], last(old('Example Peak – Example Hut S', descent(0, 0, 1500))))).toEqual(['Example Peak S']);
    expect(carry([fresh('Example Peak S', descent(0, 0, 1500))], last(old('Example Peak – Example Hut S', descent(0, 0, 300))))).toEqual(['Example Peak S']);
  });

  it('numbers on a rule name a carried name already has, past any other loop’s', () => {
    const names = carry(
      [fresh('Example Peak S', descent(1000)), fresh('Example Hut S', descent(0)), fresh('Example Peak S 2', descent(2000))],
      last(old('Example Peak S', descent(0))),
    );
    expect(names).toEqual(['Example Peak S 3', 'Example Peak S', 'Example Peak S 2']);
    expect(new Set(names).size).toBe(names.length);
  });

  it('never carries a name past a turn of more than 67.5° from the side it says; a carried name keeps its side', () => {
    // two short loops from one top, sharing most of their line within 150 m: the old one goes down S
    const south = descent(0, 0, 200);
    const from = last(old('Example Peak – Example Hut S', south));
    /** 200 m from the same top at a bearing, as the model draws it: a point every 50 m. */
    const at = (deg: number): LonLat[] =>
      [0, 50, 100, 150, 200].map((m): LonLat => [19 + (m * Math.sin((deg * Math.PI) / 180)) / M_LON, 50 + (m * Math.cos((deg * Math.PI) / 180)) / 111_320]);
    // due E: 90° from S, its rule name
    expect(carriedNames([fresh('Example Peak E', at(90))], from, S.loops)).toEqual([{ name: 'Example Peak E', side: 'E' }]);
    // SE, on the line between the sides: 46° from S, the name and its side carried
    expect(carriedNames([fresh('Example Peak E', at(134))], from, S.loops)).toEqual([{ name: 'Example Peak – Example Hut S', side: 'S' }]);
    // at the limit: 67° from S carried, 68° not
    expect(carriedNames([fresh('Example Peak E', at(113))], from, S.loops)[0]!.name).toBe('Example Peak – Example Hut S');
    expect(carriedNames([fresh('Example Peak E', at(112))], from, S.loops)[0]!.name).toBe('Example Peak E');
  });

  it('numbers a name the rules numbered on from its stem, never twice', () => {
    // the live build had "… S 1" and "… S 2": A keeps "S 2" by its line, B's rule name is "S 2" too, and "S 1" is free
    const a = fresh('Example Peak S 1', descent(0), 300);
    const b = { ...fresh('Example Peak S 2', descent(2000), 100), stem: 'Example Peak S' };
    expect(carry([a, b], last(old('Example Peak S 2', descent(0))))).toEqual(['Example Peak S 2', 'Example Peak S 1']);
    // with "S 1" carried as well, B goes on to "S 3"
    const c = fresh('Example Peak S 3', descent(4000), 50);
    expect(carry([a, b, c], last(old('Example Peak S 2', descent(0)), old('Example Peak S 1', descent(4000))))).toEqual(['Example Peak S 2', 'Example Peak S 3', 'Example Peak S 1']);
  });

  it('uses each old name once', () => {
    const names = carry([fresh('Example Peak S 1', descent(0), 300), fresh('Example Peak S 2', descent(20), 100)], last(old('Example Hut S', descent(0)), old('Example Hut S', descent(20))));
    expect(names).toEqual(['Example Hut S', 'Example Peak S 2']);
  });

  it('leaves the rule names with no last names, none for the spot, or names made by other rules', () => {
    const loops = [fresh('Example Peak S', descent(0))];
    expect(carry(loops, null)).toEqual(['Example Peak S']);
    expect(carry(loops, last())).toEqual(['Example Peak S']);
    expect(carry(loops, { version: NAMES_VERSION + 1, loops: [old('Example Peak – Example Hut S', descent(0))] })).toEqual(['Example Peak S']);
  });
});
