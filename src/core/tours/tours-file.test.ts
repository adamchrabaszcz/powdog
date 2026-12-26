import { describe, expect, it } from 'vitest';
import { lineDistanceM, metresBetween } from './geometry.ts';
import { DEFAULT_TOURS as S, settingsHash } from './settings.ts';
import { ROAD_ROW, at, lonLatAt, syntheticElements, syntheticRaster } from './synthetic.fixture.ts';
import { MODELLED, TOURS_LAYERS, TRACK_LAYERS, type ToursFile, type ToursInput, buildToursFile } from './tours-file.ts';
import { validateToursFile } from './validate.ts';

const raster = syntheticRaster();
const input = (over: Partial<ToursInput> = {}): ToursInput => ({
  spot: { id: 'example-spot', lat: 50.08, lon: 15.52, avalanche: { feed: 'CZ', region: 'CZ-01' } },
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

  it('passes its own check, every feature with its layer and source', () => {
    expect(validateToursFile(file)).toEqual([]);
    for (const f of file.features) {
      expect(TOURS_LAYERS).toContain(f.properties.layer);
      expect(f.properties.source).toBeTruthy();
    }
  });

  it('has the loop’s base, descent, ride-out, way up in pieces, other runs, the ways down, steep slopes and OSM layers', () => {
    for (const layer of ['base', 'loop-main', 'loop-out', 'loop-up', 'runs', 'down', 'steep', 'trail', 'peak', 'park-zone']) expect(of(file, layer).length, layer).toBeGreaterThan(0);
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

  it('rides out separately, along the valley, and marks only the way up’s stretch beside it', () => {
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
    for (const f of ups.filter((x) => x.properties.beside === false)) expect(coords(f).some((p) => Math.min(toOut(p), toMain(p)) > S.beside.withinM)).toBe(true);
  });

  it('counts each run option’s metres over each steep class (none on an 18° slope)', () => {
    for (const f of of(file, 'runs')) expect(f.properties.steepM).toEqual({ 30: 0, 35: 0, 40: 0 });
  });

  it('still makes a valid file for a spot with no base, without base and loop layers (decision 9)', () => {
    const none = buildToursFile(input({ elements: syntheticElements({ carPark: false }) }));
    expect(validateToursFile(none)).toEqual([]);
    for (const layer of ['base', 'loop-main', 'loop-out', 'loop-up', 'runs']) expect(of(none, layer)).toEqual([]);
    for (const layer of ['down', 'steep', 'trail', 'peak']) expect(of(none, layer).length, layer).toBeGreaterThan(0);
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
    expect(broken((f) => delete firstOf(f, 'runs').properties.grade).join()).toMatch(/no grade array/);
    expect(broken((f) => ((firstOf(f, 'loop-main').properties.grade as number[])[0] = -3)).join()).toMatch(/angle/);
  });

  it('rejects a feature without its source, or with the wrong geometry', () => {
    expect(broken((f) => delete (firstOf(f, 'steep').properties as Record<string, unknown>).source).join()).toMatch(/no source/);
    expect(broken((f) => (firstOf(f, 'base').geometry.type = 'LineString')).join()).toMatch(/base can't be a LineString/);
  });
});
