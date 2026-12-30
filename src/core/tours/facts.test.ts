import { describe, expect, it } from 'vitest';
import type { Base } from './bases.ts';
import { type NamedPlace, type PlaceKind, bottomName, descentStart, lineMiddle, nameNear, nameNearLine, rideOutTrail, steepestDeg, streamNear } from './facts.ts';
import { densify, lengthM, metresBetween } from './geometry.ts';
import { cellLonLat, terrainOf } from './grid.ts';
import { W, syntheticRaster } from './synthetic.fixture.ts';
import type { LonLat } from './types.ts';

/** A point `m` metres north of 50°N 19°E. */
const northBy = (m: number) => ({ lat: 50 + m / 111_320, lon: 19 });
const place = (name: string, kind: PlaceKind, m: number): NamedPlace => ({ name, kind, ele: 1000, ...northBy(m) });
const top = northBy(0);
/** A point `south` metres south and `east` metres east of 50°N 19°E. */
const offset = (south: number, east: number) => ({ lat: 50 - south / 111_320, lon: 19 + east / (111_320 * Math.cos((50 * Math.PI) / 180)) });
const placeAt = (name: string, kind: PlaceKind, south: number, east: number, ele = 1000): NamedPlace => ({ name, kind, ele, ...offset(south, east) });
const lonLat = (south: number, east: number): LonLat => [offset(south, east).lon, offset(south, east).lat];
/** A descent from 50°N 19°E straight south for `m` metres, a point every 100 m. */
const southFor = (m: number): LonLat[] => Array.from({ length: m / 100 + 1 }, (_, k) => [offset(k * 100, 0).lon, offset(k * 100, 0).lat]);

describe('steepestDeg: the terrain’s slope held over a stretch (#346)', () => {
  // the made-up valley's grid, every cell 20°; a line down column 40 from row 10 to row 60, a point every 10 m
  const terrainWith = (steep: Record<number, number>) => {
    const t = terrainOf(syntheticRaster());
    t.slope.fill(20);
    for (const [y, deg] of Object.entries(steep)) t.slope[Number(y) * t.w + 40] = deg;
    return t;
  };
  const grid = terrainOf(syntheticRaster());
  const line: LonLat[] = densify([cellLonLat(grid, 10 * W + 40), cellLonLat(grid, 60 * W + 40)], 10);

  it('doesn’t count a lone steep cell the line passes: about 30 m, under the 60 m stretch', () => {
    expect(steepestDeg(terrainWith({ 30: 67 }), line, 60)).toBe(20);
  });

  it('counts a stretch of 60 m and more, at the lowest slope along it', () => {
    // three cells, about 90 m of line
    expect(steepestDeg(terrainWith({ 30: 41, 31: 40, 32: 42 }), line, 60)).toBe(40);
    // with a stretch of 0, the steepest single point, as before
    expect(steepestDeg(terrainWith({ 30: 67 }), line, 0)).toBe(67);
  });

  it('is never less than the line’s own steepest grade', () => {
    expect(steepestDeg(terrainWith({ 30: 67 }), line, 60, [12, 35.4, 20])).toBe(35);
    expect(steepestDeg(terrainWith({ 30: 41, 31: 40, 32: 42 }), line, 60, [12, 30])).toBe(40);
  });

  it('never reads a class below a steep band under the line: a short 40° crossing is 40, a lone cliff the top class', () => {
    const classes = [30, 35, 40];
    // two 30 m cells of 40°+ (the line's points in them span about 50 m) under an otherwise 20° line: under the 60 m stretch, still a red band
    expect(steepestDeg(terrainWith({ 30: 41, 31: 42 }), line, 60, [], classes)).toBe(40);
    // a lone 67° cell reads 40°, the top class, not 67°
    expect(steepestDeg(terrainWith({ 30: 67 }), line, 60, [], classes)).toBe(40);
    // a 35° cell, the 35° class
    expect(steepestDeg(terrainWith({ 30: 36 }), line, 60, [], classes)).toBe(35);
    // a stretch held steeper than the top class still says its own degrees
    expect(steepestDeg(terrainWith({ 30: 46, 31: 45, 32: 47 }), line, 60, [], classes)).toBe(45);
    // gentle all the way: no class
    expect(steepestDeg(terrainWith({}), line, 60, [12, 18], classes)).toBe(20);
  });

  it('takes the whole line’s lowest slope when the line is shorter than the stretch', () => {
    expect(steepestDeg(terrainWith({ 30: 41, 31: 40, 32: 42 }), line.slice(0, 3), 60)).toBe(20);
    expect(steepestDeg(terrainWith({}), [], 60)).toBe(0);
  });
});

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

  it('takes the highest of the best kind in reach, not the nearest', () => {
    const places = [placeAt('Example Low Peak', 'peak', 0, 50, 1300), placeAt('Example High Peak', 'peak', 100, 600, 1450)];
    expect(nameNearLine(span, places, 700)).toBe('Example High Peak');
    // a single point still asks for the nearest
    expect(nameNear(offset(0, 0), places, 700)).toBe('Example Low Peak');
  });

  it('keeps the kind first: a hut higher than a peak in reach doesn’t beat it', () => {
    expect(nameNearLine(span, [placeAt('Example Peak', 'peak', 0, 400, 1300), placeAt('Example Hut', 'hut', 0, 50, 1500)], 700)).toBe('Example Peak');
  });

  it('never takes a higher peak just out of reach', () => {
    // 710 m east of the first point, farther still from the rest of the span
    expect(nameNearLine(span, [placeAt('Example Peak', 'peak', 0, 200, 1300), placeAt('Example High Peak', 'peak', 0, 710, 1600)], 700)).toBe('Example Peak');
  });

  it('takes the nearer of two as high, then by name', () => {
    expect(nameNearLine(span, [placeAt('Example Far Peak', 'peak', 0, 500, 1400), placeAt('Example Near Peak', 'peak', 0, 100, 1400)], 700)).toBe('Example Near Peak');
    expect(nameNearLine(span, [placeAt('Example B Peak', 'peak', 0, 100, 1400), placeAt('Example A Peak', 'peak', 0, 100, 1400)], 700)).toBe('Example A Peak');
  });
});

describe('streamNear: the stream a descent goes down (#426)', () => {
  const descent = southFor(1000);
  const creek = (name: string, east: number) => ({ name, line: [lonLat(300, east), lonLat(500, east), lonLat(700, east)] });

  it('is the halfway point by length', () => {
    const mid = lineMiddle([lonLat(0, 0), lonLat(100, 0), lonLat(1000, 0)]);
    expect(metresBetween([mid.lon, mid.lat], lonLat(500, 0))).toBeLessThan(0.01);
  });

  it('is the named stream nearest the descent’s middle, within the reach', () => {
    expect(streamNear(descent, [creek('Example Creek', 250), creek('Example Brook', 100)], 300)).toBe('Example Brook');
    expect(streamNear(descent, [creek('Example Creek', 350)], 300)).toBeNull();
    expect(streamNear(descent, [], 300)).toBeNull();
  });

  it('measures to the stream’s line, not only its points', () => {
    // two points 500 m from the middle, the line between them 50 m east of it
    const sparse = { name: 'Example Creek', line: [lonLat(0, 50), lonLat(1000, 50)] };
    expect(streamNear(descent, [sparse], 300)).toBe('Example Creek');
  });
});

describe('rideOutTrail: the marked trail a ride-out follows (#426)', () => {
  // a ride-out south for 900 m, a point every 100 m: ten points
  const rideOut = southFor(900);
  const route = (colour: 'red' | 'blue' | null, name: string | null, fromM: number, toM: number, east = 20) => ({ colour, name, lines: [[lonLat(fromM, east), lonLat(toM, east)]] });

  it('is the colour of the route most of its points lie along', () => {
    expect(rideOutTrail(rideOut, [route('blue', 'Example Blue Way', 0, 400), route('red', 'Example Red Way', 0, 900)], 50)).toBe('red trail');
  });

  it('needs a third of the ride-out’s points along the route', () => {
    // 0 to 200 m: three of ten points
    expect(rideOutTrail(rideOut, [route('red', null, 0, 200)], 50)).toBeNull();
    // 0 to 300 m: four of ten
    expect(rideOutTrail(rideOut, [route('red', null, 0, 300)], 50)).toBe('red trail');
  });

  it('only counts points within the reach of the route', () => {
    expect(rideOutTrail(rideOut, [route('red', null, 0, 900, 80)], 50)).toBeNull();
  });

  it('says a route without a colour by its name, and nothing for one without either', () => {
    expect(rideOutTrail(rideOut, [route(null, 'Example Valley Way', 0, 900)], 50)).toBe('Example Valley Way');
    expect(rideOutTrail(rideOut, [route(null, null, 0, 900)], 50)).toBeNull();
    expect(rideOutTrail([], [route('red', null, 0, 900)], 50)).toBeNull();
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

  it('skips a place called like the loop’s top, for the next one or the car park', () => {
    const hut = placeAt('Example Hut', 'hut', 600, 0);
    expect(bottomName(split, [hut, placeAt('Example Village', 'village', 1000, 0)], 1500, 'Example Hut')).toBe('Example Village');
    expect(bottomName(split, [hut], 1500, 'Example Hut')).toBe('Example car park');
    expect(bottomName(lift, [hut], 1500, 'Example Hut')).toBeNull();
    expect(bottomName({ ...split, places: [car('Example Hut', 0)] }, [hut], 1500, 'Example Hut')).toBeNull();
  });
});
