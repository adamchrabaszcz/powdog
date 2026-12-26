import { describe, expect, it } from 'vitest';
import { liftBases, liftsOf } from './bases.ts';
import { cellAt } from './grid.ts';
import { runModel } from './model.ts';
import { DEFAULT_TOURS as S } from './settings.ts';
import { CAR_PARK, ROAD_ROW, at, syntheticElements, syntheticRaster } from './synthetic.fixture.ts';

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
});
