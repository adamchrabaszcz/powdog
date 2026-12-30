import { describe, expect, it } from 'vitest';
import { carParks, liftBases, liftsOf, pisteLines, splitBases } from './bases.ts';
import { cutToWayHome } from './cut-back.ts';
import { metresBetween } from './geometry.ts';
import { cellAt, cellLonLat, heightAt, terrainOf, xOf } from './grid.ts';
import { type Loop, basePointOf, findLoops, loopPlace } from './loops.ts';
import { buildMasks } from './masks.ts';
import { runModel } from './model.ts';
import type { KeptRun } from './runs.ts';
import { DEFAULT_TOURS as S } from './settings.ts';
import { CAR_PARK, ROAD_ROW, at, syntheticElements, syntheticRaster } from './synthetic.fixture.ts';
import type { OsmElement } from './types.ts';

const model = runModel(syntheticRaster(), syntheticElements({ lift: true }), S);
const t = terrainOf(syntheticRaster());

/** `n` runs straight down the column `x`, from row 10 to the road. */
function down(x: number, n: number): KeptRun[] {
  const path = Int32Array.from({ length: ROAD_ROW - 9 }, (_, k) => (10 + k) * t.w + x);
  return Array.from({ length: n }, () => ({ start: path[0]!, end: path.at(-1)!, dropM: t.z[path[0]!]! - t.z[path.at(-1)!]!, path }));
}

/** The split loops of the runs `kept`, on the made-up valley with `elements`, straight from `findLoops`. */
function splitLoops(kept: KeptRun[], elements: OsmElement[] = syntheticElements(), s = S): Loop[] {
  const masks = buildMasks(t, elements, s.cover.corridorMinForestCells);
  return findLoops(t, masks, kept, splitBases(carParks(t, elements, s.loops.maxParkElevM), s.bases.mergeM), 'split', s);
}
const w = model.terrain.w;
const xy = (i: number) => [i % w, Math.floor(i / w)] as const;
/** The share of `a`'s descent points within `copySharedM` of one of `b`'s. */
const sharedShare = (a: Loop, b: Loop) => a.main.filter((p) => b.main.some((q) => metresBetween(p, q) <= S.loops.copySharedM)).length / a.main.length;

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

  it('finds a lift loop per way down from the lift: hike at most 300 m above its top station, out to its bottom station (#382)', () => {
    const lift = model.loops.filter((l) => l.mode === 'lift');
    expect(lift).toHaveLength(2);
    const elements = syntheticElements({ lift: true });
    const [system] = liftBases(model.terrain, liftsOf(model.terrain, elements), pisteLines(elements), S.loops);
    for (const loop of lift) {
      expect(loop.base.name).toBe('Example Lift');
      expect(loop.topRoot).toBe(system!.ups[0]);
      expect(model.terrain.z[loop.top]! - model.terrain.z[loop.topRoot]!).toBeLessThanOrEqual(S.loops.liftMaxHikeM);
      expect(loop.out.at(-1)).toBe(system!.outs[0]);
    }
    // the quieter one's descent is its own, not a near-copy of the busier one's
    expect(sharedShare(lift[1]!, lift[0]!)).toBeLessThan(S.loops.copyMaxSharedShare);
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

describe('findLoops: lift loops ride the ski area’s lifts (#447)', () => {
  const way = (id: number, tags: Record<string, string>, cells: [number, number][]): OsmElement => ({ type: 'way', id, tags, geometry: cells.map(([x, y]) => at(x, y)) });
  // a higher lift on the slope, a lower one from the valley, their bottoms about 1 km apart, and a piste from the
  // higher lift's top down to the lower one's bottom: one ski area. The higher lift is the system's first place
  const upper = way(21, { aerialway: 'chair_lift', name: 'Example Upper Lift' }, [
    [50, 60],
    [50, 15],
  ]);
  const lower = way(22, { aerialway: 'chair_lift', name: 'Example Lower Lift' }, [
    [65, ROAD_ROW + 1],
    [65, 60],
  ]);
  const run = way(23, { 'piste:type': 'downhill', name: 'Example Run' }, [
    [50, 15],
    [58, 50],
    [65, ROAD_ROW],
  ]);
  const resort = runModel(syntheticRaster(), [...syntheticElements(), upper, lower, run], S);
  const apart = runModel(syntheticRaster(), [...syntheticElements(), upper, lower], S);
  const upperTop = cellAt(t, at(50, 15));
  const lowerBottom = cellAt(t, at(65, ROAD_ROW + 1));
  const fromUpperTop = (m: typeof model) => m.loops.filter((l) => l.mode === 'lift' && l.topRoot === upperTop);

  it('rides the higher lift up and out to the lower lift’s bottom: its way up starts at the higher top, no hike beside the lift', () => {
    const loops = fromUpperTop(resort);
    expect(loops.length).toBeGreaterThan(0);
    for (const l of loops) {
      expect(l.base.places.map((p) => p.name)).toEqual(['Example Upper Lift', 'Example Lower Lift']);
      expect(l.up[0]).toBe(upperTop);
      expect(l.out.at(-1)).toBe(lowerBottom);
    }
    // two lift systems without the piste: no loop from the higher top rides out to the lower bottom
    expect(fromUpperTop(apart).filter((l) => l.out.at(-1) === lowerBottom)).toEqual([]);
  });

  it('takes the bottom station its ride-out ends at as its place: the second lift’s, not the first', () => {
    for (const l of fromUpperTop(resort)) expect(l.busiestPlace).toBe(1);
  });

  it('pins a lift loop with no ride-out at the system’s lowest bottom, not its first lift’s', () => {
    const elements = [...syntheticElements(), upper, lower, run];
    const [system] = liftBases(t, liftsOf(t, elements), pisteLines(elements), S.loops);
    expect(system!.places.map((p) => p.name)).toEqual(['Example Upper Lift', 'Example Lower Lift']);
    const upperBottom = cellAt(t, at(50, 60));
    // no ride-out: the lowest bottom, where the base's own point is, whatever top its runs went up from
    expect(loopPlace(system!, 'lift', upperTop, [])).toBe(1);
    expect(basePointOf({ mode: 'lift', base: system!, busiestPlace: 1 })).toEqual({ lat: system!.lat, lon: system!.lon });
    // a ride-out: the station it ends at
    expect(loopPlace(system!, 'lift', upperTop, [lowerBottom - 1, upperBottom])).toBe(0);
    expect(loopPlace(system!, 'lift', upperTop, [upperBottom - 1, lowerBottom])).toBe(1);
  });

  it('keeps a split loop’s place the car park its busiest way up leaves from', () => {
    const parks = splitBases(carParks(t, syntheticElements(), S.loops.maxParkElevM), S.bases.mergeM);
    const park = cellAt(t, at(...CAR_PARK));
    expect(loopPlace(parks[0]!, 'split', park, [])).toBe(0);
    expect(loopPlace(parks[0]!, 'split', park, [park + 1])).toBe(0);
  });

  it('still hikes from the highest top to a start above it, up to liftMaxHikeM', () => {
    const z = resort.terrain.z;
    const hikes = fromUpperTop(resort).map((l) => z[l.top]! - z[l.topRoot]!);
    expect(hikes.some((h) => h > 0)).toBe(true);
    for (const h of hikes) expect(h).toBeLessThanOrEqual(S.loops.liftMaxHikeM);
  });
});

describe('runModel: split loops don’t depend on lifts (#424)', () => {
  const noLift = runModel(syntheticRaster(), syntheticElements(), S);
  const disused = runModel(
    syntheticRaster(),
    syntheticElements({ lift: true }).map((el) => (el.id === 20 ? { ...el, tags: { ...el.tags, disused: 'yes' } } : el)),
    S,
  );
  const ofMode = (m: typeof model, mode: Loop['mode']) => m.loops.filter((l) => l.mode === mode);
  const runsOf = (m: typeof model, mode: Loop['mode']) => m.log[mode].rounds.reduce((n, r) => n + r.kept + r.dropped, 0);

  it('makes the same split loops with the lift, without it, and with it disused', () => {
    expect(ofMode(model, 'split')).toHaveLength(1);
    expect(ofMode(model, 'split')).toEqual(ofMode(noLift, 'split'));
    expect(ofMode(disused, 'split')).toEqual(ofMode(noLift, 'split'));
    expect(runsOf(model, 'split')).toBe(runsOf(noLift, 'split'));
  });

  it('still starts lift mode’s runs from the lift’s top, so a lift changes the lift loops', () => {
    expect(runsOf(model, 'lift') - runsOf(noLift, 'lift')).toBe(S.runs.rounds * S.starts.perLiftTop);
    expect(runsOf(disused, 'lift')).toBe(runsOf(noLift, 'lift'));
    expect(ofMode(model, 'lift').length).toBeGreaterThan(0);
    expect(ofMode(noLift, 'lift')).toEqual([]);
  });

  it('still draws the ways down from the lift’s top, apart from the split runs; a disused lift draws none', () => {
    // the down lines' cells within 700 m of the lift's top station, at (65, 10), weighted by their runs
    const nearTop = (m: typeof model) =>
      m.down.reduce((n, l) => n + l.cells.filter((c) => metresBetween(cellLonLat(m.terrain, c), cellLonLat(m.terrain, cellAt(m.terrain, at(65, 10)))) <= 700).length * l.runs, 0);
    expect(nearTop(model)).toBeGreaterThan(2 * nearTop(noLift));
    expect(disused.down).toEqual(noLift.down);
  });
});

describe('findLoops: runs cut back to a way home (#373)', () => {
  const way = (id: number, tags: Record<string, string>, cells: [number, number][]): OsmElement => ({ type: 'way', id, tags, geometry: cells.map(([x, y]) => at(x, y)) });
  // the valley road stops at x = 35; east of a gap another stretch of it leads nowhere near the car, so the runs
  // ending there have no way home. A path comes down across the slope from the east to the track. A shelter high up
  // in the east starts runs there that all go down one way, across the path (#424): the cut runs' loop, by far.
  const cutOff: OsmElement[] = [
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
    { type: 'node', id: 3, tags: { amenity: 'shelter' }, ...at(63, 3) },
  ];
  // the first pass alone: no extra loop has this many runs (nor a second way down from a base, #382)
  const firstOnly = { ...S, loops: { ...S.loops, groupMinRuns: Number.MAX_SAFE_INTEGER } };
  const both = runModel(syntheticRaster(), cutOff, S).loops;
  const first = runModel(syntheticRaster(), cutOff, firstOnly).loops;

  it('keeps the first loops exactly as they are and adds one made of the cut runs', () => {
    expect(first).toHaveLength(1);
    expect(both).toHaveLength(2);
    expect(both[0]).toEqual(first[0]);
    const extra = both[1]!;
    expect(extra.mode).toBe('split');
    expect(extra.runs).toBeGreaterThanOrEqual(S.loops.groupMinRuns);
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
    const wide = { ...S, loops: { ...S.loops, copySharedM: 10_000 } };
    expect(runModel(syntheticRaster(), cutOff, wide).loops).toEqual(first);
  });

  it('leaves the loops as the first pass makes them where no cut run makes a loop', () => {
    // two ways down home, and 20 runs past the gap into the valley with no way home: cut back, too few for a loop
    const kept = [...down(8, 150), ...down(34, 120), ...down(60, 20)];
    expect(cutToWayHome(t, buildMasks(t, cutOff, S.cover.corridorMinForestCells), kept, splitBases(carParks(t, cutOff, S.loops.maxParkElevM), S.bases.mergeM), 'split', S).length).toBeGreaterThan(0);
    // no run is cut back: the first pass alone
    const noCutBack = { ...S, runs: { ...S.runs, keepMinCells: Number.MAX_SAFE_INTEGER } };
    const plain = splitLoops(kept, cutOff, noCutBack);
    expect(plain).toHaveLength(2);
    expect(splitLoops(kept, cutOff)).toEqual(plain);
  });
});

describe('findLoops: a loop per way down from a base (#382)', () => {
  const descentX = (l: Loop) => xOf(t, l.main[0]![0]);

  it('makes two loops for one car park whose runs go down two clearly different ways, each with its own descent', () => {
    const loops = splitLoops([...down(8, 150), ...down(34, 120)]);
    expect(loops.map((l) => l.runs)).toEqual([150, 120]);
    expect(loops[0]!.base).toBe(loops[1]!.base);
    expect(loops[0]!.base.places.map((p) => p.name)).toEqual(['Example car park']);
    expect(Math.abs(descentX(loops[0]!) - 8)).toBeLessThanOrEqual(2);
    expect(Math.abs(descentX(loops[1]!) - 34)).toBeLessThanOrEqual(2);
    expect(sharedShare(loops[1]!, loops[0]!)).toBeLessThan(S.loops.copyMaxSharedShare);
  });

  it('takes each loop’s top where its descent starts, its way up’s start from there (#398)', () => {
    const loops = splitLoops([...down(8, 150), ...down(34, 120)]);
    const park = cellAt(t, at(...CAR_PARK));
    for (const l of loops) {
      expect(l.top).toBe(cellAt(t, { lon: l.main[0]![0], lat: l.main[0]![1] }));
      expect(l.topRoot).toBe(park);
    }
    // the smoothed descent starts below its runs' common start: the busiest start is no longer the top
    expect(loops[0]!.top).not.toBe(down(8, 1)[0]!.start);
  });

  it('keeps one loop holding all the runs where the second way has fewer runs than the floor', () => {
    // the floor: max(15% of 170, 100) = 100 runs
    const loops = splitLoops([...down(8, 150), ...down(34, 20)]);
    expect(loops).toHaveLength(1);
    expect(loops[0]!.runs).toBe(170);
  });

  it('drops a quieter way down whose descent is a near-copy of the busier one’s', () => {
    // four cells apart: other blocks, so another group, but every point within copySharedM of the busier descent
    const kept = [...down(8, 150), ...down(12, 120)];
    const loops = splitLoops(kept);
    expect(loops.map((l) => l.runs)).toEqual([150]);
    // with "near" closer than the two descents, both are kept
    expect(splitLoops(kept, syntheticElements(), { ...S, loops: { ...S.loops, copySharedM: 10 } })).toHaveLength(2);
  });
});
