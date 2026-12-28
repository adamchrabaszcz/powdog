import { describe, expect, it } from 'vitest';
import { liftBases, liftsOf } from './bases.ts';
import { cellAt, heightAt, xOf } from './grid.ts';
import { runModel } from './model.ts';
import { DEFAULT_TOURS as S } from './settings.ts';
import { CAR_PARK, ROAD_ROW, at, syntheticElements, syntheticRaster } from './synthetic.fixture.ts';
import type { OsmElement } from './types.ts';

const model = runModel(syntheticRaster(), syntheticElements({ lift: true }), S);
const w = model.terrain.w;
const xy = (i: number) => [i % w, Math.floor(i / w)] as const;

describe('findLoops (#337, ADR 0024)', () => {
  it('finds a split loop for the car park below 1,100 m: skins from it, rides down, rides out back to it', () => {
    const split = model.loops.filter((l) => l.mode === 'split');
    expect(split).toHaveLength(1);
    const loop = split[0]!;
    expect(loop.base.places.map((p) => p.name)).toEqual(['Example car park']);
    expect(loop.runs).toBeGreaterThanOrEqual(S.loops.lineMinRuns * 3);
    expect(loop.topRoot).toBe(cellAt(model.terrain, at(...CAR_PARK)));
    expect(model.terrain.z[loop.top]! - model.terrain.z[loop.topRoot]!).toBeGreaterThan(500);
    // one way up, from the car park to the cell where the descent starts
    expect(loop.up[0]).toBe(cellAt(model.terrain, at(...CAR_PARK)));
    expect(loop.up.at(-1)).toBe(cellAt(model.terrain, { lon: loop.main[0]![0], lat: loop.main[0]![1] }));
    expect(loop.rideOutM).toBeLessThanOrEqual(S.loops.maxRideOutM);
  });

  it('rides out along the valley, apart from the descent down the slope', () => {
    const loop = model.loops.find((l) => l.mode === 'split')!;
    expect(loop.out.length).toBeGreaterThan(2);
    for (const c of loop.out) expect(Math.abs(xy(c)[1] - ROAD_ROW)).toBeLessThanOrEqual(S.loops.parkReachCells);
    expect(loop.out.at(-1)).toBe(cellAt(model.terrain, at(...CAR_PARK)));
    // the descent's lines are on the slope, the ride-out isn't
    const slopeCells = loop.lines.flatMap((l) => l.cells).filter((c) => xy(c)[1] < ROAD_ROW - 5);
    expect(slopeCells.length).toBeGreaterThan(0);
    expect(loop.out.some((c) => slopeCells.includes(c))).toBe(false);
  });

  it('finds a lift loop for the lift: hike at most 300 m above its top station, out to its bottom station', () => {
    const lift = model.loops.filter((l) => l.mode === 'lift');
    expect(lift).toHaveLength(1);
    const loop = lift[0]!;
    expect(loop.base.name).toBe('Example Lift');
    const [system] = liftBases(model.terrain, liftsOf(model.terrain, syntheticElements({ lift: true })), S.loops);
    expect(loop.topRoot).toBe(system!.ups[0]);
    expect(model.terrain.z[loop.top]! - model.terrain.z[loop.topRoot]!).toBeLessThanOrEqual(S.loops.liftMaxHikeM);
    expect(loop.out.at(-1)).toBe(system!.outs[0]);
  });

  it('finds no loop without a car park or lift', () => {
    expect(runModel(syntheticRaster(), syntheticElements({ carPark: false }), S).loops).toEqual([]);
  });

  it('finds no split loop from a car park at or above 1,100 m', () => {
    const high = runModel(syntheticRaster(() => 400), syntheticElements(), S); // the whole valley 400 m higher
    expect(high.loops).toEqual([]);
  });

  it('keeps a loop only when its descent drops at least minDescentDropM: none is a stub (#349)', () => {
    const t = model.terrain;
    const drop = (l: (typeof model.loops)[number]) => heightAt(t, l.main[0]![0], l.main[0]![1]) - heightAt(t, l.main.at(-1)![0], l.main.at(-1)![1]);
    for (const l of model.loops) expect(drop(l)).toBeGreaterThanOrEqual(S.loops.minDescentDropM);
    // just above the split loop's own drop, it's no longer a loop; the lift loop is decided on its own
    const split = model.loops.find((l) => l.mode === 'split')!;
    const strict = { ...S, loops: { ...S.loops, minDescentDropM: drop(split) + 1 } };
    const fewer = runModel(syntheticRaster(), syntheticElements({ lift: true }), strict);
    expect(fewer.loops.filter((l) => l.mode === 'split')).toEqual([]);
    for (const l of fewer.loops) expect(drop(l)).toBeGreaterThanOrEqual(strict.loops.minDescentDropM);
  });
});

describe('findLoops: runs cut back to a way home (#373)', () => {
  const way = (id: number, tags: Record<string, string>, cells: [number, number][]): OsmElement => ({ type: 'way', id, tags, geometry: cells.map(([x, y]) => at(x, y)) });
  // the valley road stops at x = 35; east of a gap another stretch of it leads nowhere near the car, so the runs
  // ending there have no way home. A path comes down across the slope from the east to the track.
  const cutOff = [
    ...syntheticElements().filter((el) => el.id !== 10),
    way(10, { highway: 'unclassified', name: 'Example Road' }, [
      [2, ROAD_ROW],
      [35, ROAD_ROW],
    ]),
    way(12, { highway: 'unclassified', name: 'Example Valley Road' }, [
      [48, ROAD_ROW],
      [77, ROAD_ROW],
    ]),
    way(13, { highway: 'path' }, [
      [77, 40],
      [40, 60],
    ]),
  ];
  // the first pass alone: no extra loop has this many runs
  const firstOnly = { ...S, loops: { ...S.loops, extraMinRuns: Number.MAX_SAFE_INTEGER } };
  const both = runModel(syntheticRaster(), cutOff, S).loops;
  const first = runModel(syntheticRaster(), cutOff, firstOnly).loops;

  it('keeps the first loops exactly as they are and adds one made of the cut runs', () => {
    expect(first).toHaveLength(1);
    expect(both).toHaveLength(2);
    expect(both[0]).toEqual(first[0]);
    const extra = both[1]!;
    expect(extra.mode).toBe('split');
    expect(extra.runs).toBeGreaterThanOrEqual(S.loops.extraMinRuns);
    // its descent starts east of the track, where the first loop's doesn't
    expect(xOf(model.terrain, first[0]!.main[0]![0])).toBeLessThan(45);
    expect(xOf(model.terrain, extra.main[0]![0])).toBeGreaterThan(45);
  });

  it('rides the extra loop out from where its runs were cut, back to the car park', () => {
    const extra = both[1]!;
    const park = cellAt(model.terrain, at(...CAR_PARK));
    expect(extra.out.length).toBeGreaterThan(2);
    expect(extra.out.at(-1)).toBe(park);
    expect(extra.rideOutM).toBeLessThanOrEqual(S.loops.maxRideOutM);
  });

  it('drops an extra loop that is a near-copy of a first loop', () => {
    // every point of its descent counts as near one of the first loop's
    const wide = { ...S, loops: { ...S.loops, extraSharedM: 10_000 } };
    expect(runModel(syntheticRaster(), cutOff, wide).loops).toEqual(first);
  });

  it('leaves the loops as the first pass makes them where no cut run makes a loop', () => {
    const plain = runModel(syntheticRaster(), syntheticElements({ lift: true }), firstOnly);
    expect(model.loops).toEqual(plain.loops);
  });
});
