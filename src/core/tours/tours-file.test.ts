import { describe, expect, it } from 'vitest';
import { namedLoops } from '../tours-names.ts';
import { lineDistanceM, metresBetween } from './geometry.ts';
import { cellAt, slopeAt, terrainOf } from './grid.ts';
import { NAMES_VERSION } from './loop-names.ts';
import { runModel } from './model.ts';
import { DEFAULT_TOURS as S, settingsHash } from './settings.ts';
import { CAR_PARK, PEAK, ROAD_ROW, VALLEY_ROW, at, lonLatAt, syntheticElements, syntheticRaster } from './synthetic.fixture.ts';
import { MODELLED, TOURS_LAYERS, TRACK_LAYERS, type ToursFile, type ToursInput, assembleToursFile, buildToursFile } from './tours-file.ts';
import type { OsmElement } from './types.ts';
import { validateToursFile } from './validate.ts';

const raster = syntheticRaster();
const input = (over: Partial<ToursInput> = {}): ToursInput => ({
  // down in the valley (a village spot): its top is Example Peak's height
  spot: { id: 'example-spot', lat: 50.08, lon: 15.52, topElevationM: 1700, lifts: true, avalanche: { feed: 'CZ', region: 'CZ-01' } },
  box: { w: raster.lon0, s: raster.lat0 - (raster.h - 1) * raster.dlat, e: raster.lon0 + (raster.w - 1) * raster.dlon, n: raster.lat0 },
  raster,
  elements: [
    ...syntheticElements(),
    {
      type: 'way',
      id: 30,
      tags: { boundary: 'national_park', name: 'Example National Park', protection_title: 'Národní park' },
      geometry: [lonLatAt(30, 0), lonLatAt(79, 0), lonLatAt(79, 60), lonLatAt(30, 60), lonLatAt(30, 0)].map(([lon, lat]) => ({ lon, lat })),
    },
  ],
  osmDate: '2026-12-20T08:00:00Z',
  built: '2026-12-26T10:00:00Z',
  dogRules: { rules: [{ osm: 'way/30', name: 'Example National Park', dogs: 'leash', source: 'the park’s rules' }] },
  ...over,
});
const file = buildToursFile(input());
// a village down the valley, about 900 m east of the car park (#426)
const villageFile = buildToursFile(input({ elements: [...input().elements, { type: 'node', id: 40, tags: { place: 'village', name: 'Example Village' }, ...at(CAR_PARK[0] + 30, VALLEY_ROW + 4) }] }));
const way = (id: number, tags: Record<string, string>, cells: [number, number][]): OsmElement => ({ type: 'way', id, tags, geometry: cells.map(([x, y]) => at(x, y)) });
const of = (f: ToursFile, layer: string) => f.features.filter((x) => x.properties.layer === layer);
const coords = (f: ToursFile['features'][number]) => f.geometry.coordinates as number[][];

describe('buildToursFile (#337, decision 8)', () => {
  it('carries its header: the spot, when, the OSM data’s date, the method, the settings and the credits', () => {
    expect(file.type).toBe('FeatureCollection');
    expect(file.meta).toMatchObject({ spot: 'example-spot', built: '2026-12-26T10:00:00Z', osmDate: '2026-12-20T08:00:00Z', method: S.method, settingsHash: settingsHash(S), modelled: MODELLED });
    expect(file.meta.sources.map((s) => s.name)).toEqual(['OpenStreetMap', 'Copernicus GLO-30']);
    expect(file.meta.attribution).toMatch(/OpenStreetMap contributors/);
    expect(file.meta.attribution).toMatch(/Copernicus/);
  });

  it('carries the box it was built on, so the map can fade out at its edge (#346)', () => {
    expect(file.meta.box).toEqual(input().box);
  });

  it('builds the same file from the same data and settings (#424)', () => {
    expect(buildToursFile(input())).toEqual(file);
  });

  it('passes its own check, every feature with its layer and source', () => {
    expect(validateToursFile(file)).toEqual([]);
    for (const f of file.features) {
      expect(TOURS_LAYERS).toContain(f.properties.layer);
      expect(f.properties.source).toBeTruthy();
    }
  });

  it('has the loop’s base, descent, ride-out, way up in pieces, the ways down, steep slopes and OSM layers', () => {
    for (const layer of ['base', 'loop-main', 'loop-out', 'loop-up', 'down', 'steep', 'trail', 'peak', 'park-zone']) expect(of(file, layer).length, layer).toBeGreaterThan(0);
    expect(of(file, 'base')[0]!.properties).toMatchObject({ id: 0, mode: 'split', name: 'Example car park', ele: 800 });
    expect(of(file, 'steep').map((f) => f.properties.deg)).toEqual([30, 35, 40]);
    expect(of(file, 'down').every((f) => f.properties.runs as number >= S.down.lineMinCount && f.properties.top === 'node/1')).toBe(true);
  });

  it('rounds: lon and lat to 5 decimals, heights to whole metres, grades to tenths, one grade per point', () => {
    for (const f of file.features) {
      const flat = JSON.stringify(f.geometry.coordinates).match(/-?\d+\.\d+/g) ?? [];
      for (const n of flat) expect(n.split('.')[1]!.length, f.properties.layer).toBeLessThanOrEqual(5);
    }
    for (const f of file.features.filter((x) => TRACK_LAYERS.includes(x.properties.layer))) {
      const c = coords(f);
      const grade = f.properties.grade as number[];
      expect(grade).toHaveLength(c.length);
      for (const p of c) expect(Number.isInteger(p[2])).toBe(true);
      for (const g of grade) expect(Math.round(g * 10) / 10).toBe(g);
    }
  });

  it('gives the descent its facts: top, climb, length, steepest, sides, park zones with dog rules, avalanche region', () => {
    const main = of(file, 'loop-main')[0]!.properties;
    expect(main).toMatchObject({ loop: 0, base: 0, mode: 'split', top: { name: 'Example Peak' }, aspects: ['S'], avalanche: { feed: 'CZ', region: 'CZ-01' } });
    expect(main.gainM as number).toBeGreaterThan(500);
    expect(main.lengthM as number).toBeGreaterThan(main.descentM as number);
    expect(main.steepestDeg).toBe(18);
    expect(main.zones).toEqual([{ osm: 'way/30', name: 'Example National Park', protection_title: 'Národní park', rule: 'national park: marked trails only', dogs: 'leash' }]);
    // the descent runs down the slope and ends at the ride-out's start
    const line = coords(of(file, 'loop-main')[0]!);
    expect(line[0]![2]!).toBeGreaterThan(line.at(-1)![2]! + 500);
  });

  it('takes the loop’s top where its descent starts: its height there, its climb from the base to there (#398)', () => {
    const t = terrainOf(raster);
    const main = of(file, 'loop-main')[0]!;
    const top = main.properties.top as { ele: number };
    const gainM = main.properties.gainM as number;
    const start = coords(main)[0]!;
    // the top is the grid cell under the descent's first point
    expect(top.ele).toBe(Math.round(t.z[cellAt(t, { lon: start[0]!, lat: start[1]! })]!));
    const baseEle = of(file, 'base')[0]!.properties.ele as number;
    expect(Math.abs(gainM - (top.ele - baseEle))).toBeLessThanOrEqual(1);
  });

  it('never gives a loop a climb below zero: a lift loop’s descent may start below the lift’s top station (#398)', () => {
    const elements = syntheticElements({ lift: true });
    const s = { ...S, area: { ...S.area, seedLiftM: 300 } };
    const model = runModel(raster, elements, s);
    // each lift loop's descent moved to start at the lift's bottom station, far below its top
    const below = { ...model, loops: model.loops.map((l) => (l.mode === 'lift' ? { ...l, top: l.base.outs[0]! } : l)) };
    expect(below.loops.filter((l) => l.mode === 'lift').every((l) => model.terrain.z[l.top]! < model.terrain.z[l.topRoot]!)).toBe(true);
    const spot = input({ spot: { id: 'example-top', ...at(65, 10), topElevationM: 1600, lifts: true, avalanche: null }, elements });
    const mains = of(assembleToursFile(below, spot, s), 'loop-main');
    expect(mains.length).toBeGreaterThan(0);
    for (const f of mains) expect(f.properties.gainM).toBe(0);
  });

  it('names each loop after its top, its bottom and the side it goes down, numbered by position where the file’s loops share a name (#384, #426)', () => {
    // no settlement near the car park: the bottom is the car park's name
    expect(of(file, 'loop-main')[0]!.properties.name).toBe('Example Peak – Example car park S');
    // the lift spot's two loops go down the same side, never with the lift's name as their bottom
    const elements = syntheticElements({ lift: true });
    const s = { ...S, area: { ...S.area, seedLiftM: 300 } };
    const spot = input({ spot: { id: 'example-top', ...at(65, 10), topElevationM: 1600, lifts: true, avalanche: null }, elements });
    const model = runModel(raster, elements, s);
    const westToEast = (f: ToursFile) =>
      of(f, 'loop-main')
        .sort((a, b) => coords(a)[0]![0]! - coords(b)[0]![0]!)
        .map((x) => x.properties.name);
    // within 1 km the peak is in reach of both tops (#426): they share a name, no stream or trail tells them apart,
    // so both are numbered, the westernmost 1
    expect(westToEast(assembleToursFile(model, spot, s))).toEqual(['Example Peak S 1', 'Example Peak S 2']);
    // within 500 m only the first: below the peak and the lift's top, two names
    const near = { ...s, facts: { ...s.facts, topNameWithinM: 500 } };
    expect(westToEast(assembleToursFile(model, spot, near))).toEqual(['Example Peak S', 'top of Example Lift S']);
  });

  it('gives each loop whose line comes back the name it had in the live build, the names file’s loops by line, not by id (#443)', () => {
    const elements = syntheticElements({ lift: true });
    const s = { ...S, area: { ...S.area, seedLiftM: 300 } };
    const spot = input({ spot: { id: 'example-top', ...at(65, 10), topElevationM: 1600, lifts: true, avalanche: null }, elements });
    const model = runModel(raster, elements, s);
    const names = (f: ToursFile) => of(f, 'loop-main').map((x) => x.properties.name);
    const live = assembleToursFile(model, spot, s);
    expect(names(live)).toHaveLength(2);
    // the live build's loops under other names, in the other order
    const kept = namedLoops(live)
      .map((l, k) => ({ ...l, name: `Example Old Name ${k}` }))
      .reverse();
    const carried = assembleToursFile(model, { ...spot, lastNames: { version: NAMES_VERSION, loops: kept } }, s);
    expect(names(carried)).toEqual(['Example Old Name 0', 'Example Old Name 1']);
    expect(validateToursFile(carried)).toEqual([]);
    // names made by other rules aren't carried, nor are there any without last names
    expect(names(assembleToursFile(model, { ...spot, lastNames: { version: NAMES_VERSION + 1, loops: kept } }, s))).toEqual(names(live));
    expect(names(assembleToursFile(model, { ...spot, lastNames: null }, s))).toEqual(names(live));
  });

  it('pins a lift loop’s base at the bottom station it ends at, with that lift’s name (#447)', () => {
    // a higher lift on the slope, a lower one from the valley, and a piste from the higher top to the lower bottom
    const elements = [
      ...syntheticElements(),
      way(21, { aerialway: 'chair_lift', name: 'Example Upper Lift' }, [
        [50, 60],
        [50, 15],
      ]),
      way(22, { aerialway: 'chair_lift', name: 'Example Lower Lift' }, [
        [65, ROAD_ROW + 1],
        [65, 60],
      ]),
      way(23, { 'piste:type': 'downhill', name: 'Example Run' }, [
        [50, 15],
        [58, 50],
        [65, ROAD_ROW],
      ]),
    ];
    const t = terrainOf(raster);
    const resort = buildToursFile(input({ spot: { id: 'example-resort', ...at(50, 15), topElevationM: Math.round(t.z[cellAt(t, at(50, 15))]!), lifts: true, avalanche: null }, elements }));
    const lift = of(resort, 'base').filter((f) => f.properties.mode === 'lift');
    expect(lift.length).toBeGreaterThan(0);
    const [lon, lat] = lonLatAt(65, ROAD_ROW + 1);
    for (const f of lift) {
      expect(f.properties.name).toBe('Example Lower Lift');
      expect(metresBetween(coords(f) as unknown as [number, number], [lon, lat])).toBeLessThan(5);
    }
    // the loop's way up starts at the higher lift's top: no hike beside the lower lift
    const up = of(resort, 'loop-up').filter((x) => x.properties.loop === lift[0]!.properties.id);
    expect(up.length).toBeGreaterThan(0);
    expect(metresBetween(coords(up[0]!)[0] as unknown as [number, number], lonLatAt(50, 15))).toBeLessThan(30);
  });

  it('names a loop’s bottom after a settlement near its base, before its car park (#426)', () => {
    expect(of(villageFile, 'loop-main')[0]!.properties.name).toBe('Example Peak – Example Village S');
    // the base pin keeps its car park's name
    expect(of(villageFile, 'base')[0]!.properties.name).toBe('Example car park');
  });

  it('rides out separately, along the valley, and marks only the way up’s stretch beside it', () => {
    // the track leaves the valley at x = 34, west of where the runs from the peak come down, and the road steps a row
    // down just before it (#424): the way up's stretch along the valley ends where the ride-out bends, apart from the
    // descent, whichever way the runs fall
    const elements: OsmElement[] = [
      ...input().elements.filter((el) => el.id !== 10 && el.id !== 11),
      way(10, { highway: 'unclassified', name: 'Example Road' }, [
        [2, ROAD_ROW],
        [32, ROAD_ROW],
        [34, ROAD_ROW + 1],
        [77, ROAD_ROW + 1],
      ]),
      way(11, { highway: 'track' }, [
        [CAR_PARK[0], ROAD_ROW],
        [34, ROAD_ROW],
        [34, 5],
        [PEAK[0], PEAK[1]],
      ]),
    ];
    const file = buildToursFile(input({ elements }));
    const out = coords(of(file, 'loop-out')[0]!);
    const roadLat = lonLatAt(0, ROAD_ROW)[1];
    for (const p of out) expect(Math.abs(p[1]! - roadLat)).toBeLessThan(0.0005);
    const ups = of(file, 'loop-up');
    const beside = ups.filter((f) => f.properties.beside === true);
    expect(beside.length).toBeGreaterThan(0);
    expect(ups.some((f) => f.properties.beside === false)).toBe(true);
    const toOut = (p: number[]) => Math.min(...out.map((q) => metresBetween([p[0]!, p[1]!], [q[0]!, q[1]!])));
    // the stretch along the valley is beside the ride-out (the one beside the descent: the next test)
    expect(beside.some((f) => coords(f).every((p) => toOut(p) < S.beside.withinM + 15))).toBe(true);
    for (const f of ups.filter((x) => x.properties.beside === false)) expect(coords(f).some((p) => toOut(p) > S.beside.withinM)).toBe(true);
  });

  it('draws one way up per loop, not one to every top: its pieces joined end to end, from the base to the descent’s start', () => {
    const twoTops = buildToursFile(input({ elements: [...syntheticElements({ lift: true }), { type: 'node', id: 3, tags: { natural: 'peak', name: 'Example West Peak' }, ...at(12, 3) }] }));
    const loops = of(twoTops, 'loop-main');
    expect(loops.length).toBeGreaterThan(1);
    for (const main of loops) {
      const id = main.properties.loop;
      const pieces = of(twoTops, 'loop-up').filter((f) => f.properties.loop === id).map(coords);
      expect(pieces.length, `loop ${id}`).toBeGreaterThan(0);
      for (let k = 1; k < pieces.length; k++) expect(pieces[k]![0], `loop ${id} piece ${k}`).toEqual(pieces[k - 1]!.at(-1));
      // split: from the car park; lift: from the lift's top station
      const base = main.properties.mode === 'lift' ? lonLatAt(65, 10) : (coords(of(twoTops, 'base').find((f) => f.properties.id === id)!) as unknown as number[]);
      const first = pieces[0]![0]!;
      const last = pieces.at(-1)!.at(-1)!;
      const start = coords(main)[0]!;
      expect(metresBetween([first[0]!, first[1]!], [base[0]!, base[1]!]), `loop ${id} from its base`).toBeLessThan(60);
      expect([last[0], last[1]], `loop ${id} to its descent`).toEqual([start[0], start[1]]);
    }
  });

  it('marks the way up beside the descent too, and not where it’s away from both the descent and the ride-out', () => {
    const toLine = (line: number[][]) => (p: number[]) => lineDistanceM([p[0]!, p[1]!], line.map((q) => [q[0]!, q[1]!] as [number, number]));
    const toOut = toLine(coords(of(file, 'loop-out')[0]!));
    const toMain = toLine(coords(of(file, 'loop-main')[0]!));
    const ups = of(file, 'loop-up').filter((f) => f.properties.loop === 0);
    const byMain = ups.filter((f) => f.properties.beside === true && coords(f).some((p) => toOut(p) > S.beside.withinM + 15));
    expect(byMain.length).toBeGreaterThan(0);
    for (const f of byMain) for (const p of coords(f)) expect(Math.min(toOut(p), toMain(p))).toBeLessThan(S.beside.withinM + 15);
    // the file's lines are thinned within simplifyM, so a piece just past the reach can read up to that much nearer
    for (const f of ups.filter((x) => x.properties.beside === false)) expect(coords(f).some((p) => Math.min(toOut(p), toMain(p)) > S.beside.withinM - S.lines.simplifyM)).toBe(true);
  });

  it('draws only the final loops: no candidate runs layer (#350)', () => {
    expect(TOURS_LAYERS).not.toContain('runs');
    expect(file.features.some((f) => (f.properties.layer as string) === 'runs')).toBe(false);
  });

  it('keeps the ride-out whole on the flat valley floor, where the heat is dropped (#350)', () => {
    const out = coords(of(file, 'loop-out')[0]!);
    expect(out.length).toBeGreaterThan(2);
    const t = terrainOf(raster);
    expect(out.every((p) => slopeAt(t, p[0]!, p[1]!) < S.heat.flatDeg)).toBe(true);
    // a heat piece may end on the flat, where it meets the valley, but runs over it nowhere
    for (const f of of(file, 'down')) for (const p of coords(f).slice(1, -1)) expect(slopeAt(t, p[0]!, p[1]!)).toBeGreaterThanOrEqual(S.heat.flatDeg);
  });

  it('keeps only the loops of the spot’s own area, numbered from 0 again (#350)', () => {
    // a lift spot at the lift's top: its lift loop belongs, the car park's tour to the far peak doesn't. A shelter
    // above the top station starts runs there, so that way down starts above the station: a way up to draw (#424)
    const elements: OsmElement[] = [...syntheticElements({ lift: true }), { type: 'node', id: 3, tags: { amenity: 'shelter' }, ...at(65, 2) }];
    const atTop = input({ spot: { id: 'example-top', ...at(65, 10), topElevationM: 1600, lifts: true, avalanche: null }, elements });
    const s = { ...S, area: { ...S.area, seedLiftM: 300 } };
    const model = runModel(raster, elements, s);
    // the lift's loops, one per way down (#382), are the model's second and third: in the file they're 0 and 1
    expect(model.loops.map((l) => l.mode)).toEqual(['split', 'lift', 'lift']);
    const top = assembleToursFile(model, atTop, s);
    expect(of(top, 'base').map((f) => [f.properties.id, f.properties.mode])).toEqual([
      [0, 'lift'],
      [1, 'lift'],
    ]);
    for (const layer of ['loop-main', 'loop-out', 'loop-up']) {
      for (const f of of(top, layer)) expect(f.properties, layer).toMatchObject({ base: f.properties.loop, mode: 'lift' });
      expect([...new Set(of(top, layer).map((f) => f.properties.loop))].sort(), layer).toEqual([0, 1]);
    }
    expect(validateToursFile(top)).toEqual([]);
  });

  it('still makes a valid file for a spot whose area holds nothing: no loops, no heat (decision 9, #350)', () => {
    const none = buildToursFile(input({ elements: syntheticElements({ carPark: false }) }));
    expect(validateToursFile(none)).toEqual([]);
    for (const layer of ['base', 'loop-main', 'loop-out', 'loop-up', 'down', 'trail', 'peak']) expect(of(none, layer), layer).toEqual([]);
    // the steep classes stay, empty
    expect(of(none, 'steep').map((f) => f.geometry.coordinates)).toEqual([[], [], []]);
  });
});

describe('validateToursFile (#337, decision 10)', () => {
  const broken = (change: (f: ToursFile) => void) => {
    const f = JSON.parse(JSON.stringify(file)) as ToursFile;
    change(f);
    return validateToursFile(f);
  };
  const firstOf = (f: ToursFile, layer: string) => f.features.find((x) => x.properties.layer === layer)!;

  it('rejects a file without its header, or with a part of it missing', () => {
    expect(broken((f) => delete (f as Partial<ToursFile>).meta)).toEqual(['no meta']);
    expect(broken((f) => (f.meta.osmDate = 'yesterday'))).toEqual(['meta.osmDate is not a UTC time']);
    expect(broken((f) => (f.meta.sources = []))).toEqual(['meta.sources missing']);
  });

  it('rejects a file without the box it was built on, or a box that isn’t one (#346)', () => {
    expect(broken((f) => delete (f.meta as Partial<ToursFile['meta']>).box)).toEqual(['meta.box missing']);
    expect(broken((f) => ((f.meta.box as unknown as Record<string, unknown>).n = '50.2'))).toEqual(['meta.box needs four numbers: w, s, e, n']);
    expect(broken((f) => (f.meta.box.e = Number.NaN))).toEqual(['meta.box needs four numbers: w, s, e, n']);
    expect(broken((f) => (f.meta.box = { w: f.meta.box.e, s: f.meta.box.s, e: f.meta.box.w, n: f.meta.box.n }))).toEqual(['meta.box must have w < e and s < n']);
    expect(broken((f) => (f.meta.box.n = f.meta.box.s))).toEqual(['meta.box must have w < e and s < n']);
  });

  it('rejects a layer the page doesn’t know', () => {
    expect(broken((f) => (f.features[0]!.properties.layer = 'glow' as never))).toEqual(['feature 0: unknown layer glow']);
  });

  it('rejects a bad coordinate: NaN, out of range, a height missing', () => {
    expect(broken((f) => (coords(firstOf(f, 'loop-main'))[1]![0] = Number.NaN)).join()).toMatch(/not a number/);
    expect(broken((f) => (coords(firstOf(f, 'down'))[0]![1] = 95)).join()).toMatch(/out of range/);
    expect(broken((f) => coords(firstOf(f, 'loop-out'))[0]!.pop()).join()).toMatch(/lon, lat, ele/);
  });

  it('rejects a track whose grades don’t match its points, or are missing', () => {
    expect(broken((f) => (firstOf(f, 'loop-up').properties.grade as number[]).pop()).join()).toMatch(/grade has \d+ values for \d+ points/);
    expect(broken((f) => delete firstOf(f, 'loop-out').properties.grade).join()).toMatch(/no grade array/);
    expect(broken((f) => ((firstOf(f, 'loop-main').properties.grade as number[])[0] = -3)).join()).toMatch(/angle/);
  });

  it('rejects a loop’s descent without its name (#384)', () => {
    expect(broken((f) => delete firstOf(f, 'loop-main').properties.name).join()).toMatch(/loop-main\): no name/);
    expect(broken((f) => (firstOf(f, 'loop-main').properties.name = '')).join()).toMatch(/no name/);
  });

  it('rejects a feature without its source, or with the wrong geometry', () => {
    expect(broken((f) => delete (firstOf(f, 'steep').properties as Record<string, unknown>).source).join()).toMatch(/no source/);
    expect(broken((f) => (firstOf(f, 'base').geometry.type = 'LineString')).join()).toMatch(/base can't be a LineString/);
  });
});
