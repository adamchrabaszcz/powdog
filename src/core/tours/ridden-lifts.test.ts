import { describe, expect, it } from 'vitest';
import { liftArea } from './area-lifts.ts';
import { liftTops, liftsOf } from './bases.ts';
import { terrainOf } from './grid.ts';
import { isRiddenLift } from './osm.ts';
import { osmLayers } from './osm-layers.ts';
import { DEFAULT_TOURS as S } from './settings.ts';
import { at, syntheticRaster } from './synthetic.fixture.ts';
import type { LonLat, OsmElement } from './types.ts';

// One rule for "a lift you can ride" (#354): lifts that don't run, goods lifts and lifts of no known kind are in no
// lift layer, lift base, run start, top name or ski area.
const raster = syntheticRaster();
const t = terrainOf(raster);
const box = { w: raster.lon0, s: raster.lat0 - (raster.h - 1) * raster.dlat, e: raster.lon0 + (raster.w - 1) * raster.dlon, n: raster.lat0 };
// every lift on the same line from the valley to the ridge, so each would seed the ski area from its top
const lift = (id: number, tags: Record<string, string>): OsmElement => ({ type: 'way', id, tags, geometry: [at(65, 93), at(65, 10)] });
const elements = [
  lift(1, { aerialway: 'chair_lift', name: 'Example Chair' }),
  lift(2, { aerialway: 'disused', name: 'Example Disused' }),
  lift(3, { aerialway: 'chair_lift', disused: 'yes', name: 'Example Old Chair' }),
  lift(4, { aerialway: 'goods', name: 'Example Goods' }),
  lift(5, { aerialway: 'yes', name: 'Example Unknown' }),
  lift(6, { 'disused:aerialway': 'chair_lift', name: 'Example Prefixed' }),
];
const top: LonLat = [at(65, 10).lon, at(65, 10).lat];

describe('isRiddenLift (#354)', () => {
  it('takes the lifts people ride', () => {
    for (const kind of ['chair_lift', 'gondola', 'cable_car', 'mixed_lift', 'drag_lift', 't-bar', 'j-bar', 'platter', 'rope_tow'])
      expect(isRiddenLift({ aerialway: kind }), kind).toBe(true);
  });

  it('leaves out stations, goods lifts, zip lines, carpets, lifts that don’t run and lifts of no known kind', () => {
    for (const kind of ['station', 'goods', 'zip_line', 'magic_carpet', 'disused', 'abandoned', 'construction', 'proposed', 'yes'])
      expect(isRiddenLift({ aerialway: kind }), kind).toBe(false);
  });

  it('leaves out a lift tagged disused, abandoned or under construction', () => {
    for (const k of ['disused', 'abandoned', 'construction']) expect(isRiddenLift({ aerialway: 'chair_lift', [k]: 'yes' }), k).toBe(false);
    expect(isRiddenLift({ aerialway: 'chair_lift', disused: 'no' })).toBe(true);
  });

  it('leaves out a way with only a lifecycle prefix, and no way without an aerialway', () => {
    expect(isRiddenLift({ 'disused:aerialway': 'chair_lift' })).toBe(false);
    expect(isRiddenLift({ 'abandoned:aerialway': 'drag_lift' })).toBe(false);
    expect(isRiddenLift({})).toBe(false);
  });

  it('matches whole values: a kind that only contains a left-out word is still ridden', () => {
    expect(isRiddenLift({ aerialway: 'goods_and_people' })).toBe(true);
  });
});

describe('only ridden lifts reach the tours (#354)', () => {
  it('draws only the chair on the map’s lift layer', () => {
    const lifts = osmLayers(elements, box, S.lines.simplifyM, S.zones).filter((f) => f.properties.layer === 'lift');
    expect(lifts.map((f) => f.properties.name)).toEqual(['Example Chair']);
  });

  it('makes only the chair a lift for the lift bases', () => {
    expect(liftsOf(t, elements).map((l) => l.name)).toEqual(['Example Chair']);
  });

  it('starts runs from, and names a top after, only the chair', () => {
    expect(liftTops(t, elements).map((p) => p.name)).toEqual(['top of Example Chair']);
  });

  it('joins only the chair to the spot’s ski area', () => {
    const lifts = liftsOf(t, elements);
    const area = liftArea(t, lifts, top, S.area);
    expect(area.joined.map((k) => lifts[k]!.name)).toEqual(['Example Chair']);
  });
});
