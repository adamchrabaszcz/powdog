import { describe, expect, it } from 'vitest';
import { distanceKm } from '../stations.ts';
import { type BasePlace, carParks, liftBases, liftTops, liftsOf, mergeNear, pisteLines, splitBases } from './bases.ts';
import { terrainOf } from './grid.ts';
import { DEFAULT_TOURS as S } from './settings.ts';
import { syntheticRaster, at } from './synthetic.fixture.ts';
import type { LatLon, OsmElement } from './types.ts';

/** A point `m` metres east of 50°N 19°E. */
const eastBy = (m: number) => ({ lat: 50, lon: 19 + m / (111_320 * Math.cos((50 * Math.PI) / 180)) });
const place = (name: string, m: number, cell: number): BasePlace => ({ name, cell, ...eastBy(m) });

describe('split bases (#337, decision 7)', () => {
  it('merges car parks 300 m apart into one base at their centroid', () => {
    const parks = [place('Example West', 0, 1), place('Example East', 300, 2)];
    expect(distanceKm(parks[0]!, parks[1]!) * 1000).toBeCloseTo(300, 0);
    const bases = splitBases(parks, 400);
    expect(bases).toHaveLength(1);
    expect(bases[0]!.places.map((p) => p.name)).toEqual(['Example West', 'Example East']);
    expect(bases[0]!.lon).toBeCloseTo(eastBy(150).lon, 6);
    expect(bases[0]!.ups).toEqual([1, 2]);
    expect(bases[0]!.outs).toEqual([1, 2]);
  });

  it('keeps car parks 500 m apart as two bases', () => {
    expect(splitBases([place('Example West', 0, 1), place('Example East', 500, 2)], 400)).toHaveLength(2);
  });

  it('doesn’t chain: three car parks in a line 300 m apart are two bases, none farther than 400 m from its first', () => {
    expect(mergeNear([eastBy(0), eastBy(300), eastBy(600)], 400)).toEqual([[0, 1], [2]]);
    expect(splitBases([place('Example A', 0, 1), place('Example B', 300, 2), place('Example C', 600, 3)], 400)).toHaveLength(2);
    expect(mergeNear([eastBy(0), eastBy(700)], 400)).toEqual([[0], [1]]);
  });
});

describe('carParks (#337)', () => {
  it('takes car parks below the limit on the grid, one per cell', () => {
    const t = terrainOf(syntheticRaster());
    const els = [
      { type: 'node' as const, id: 1, tags: { amenity: 'parking', name: 'Example low' }, ...at(20, 93) },
      { type: 'node' as const, id: 2, tags: { amenity: 'parking' }, ...at(20, 93) },
      { type: 'node' as const, id: 3, tags: { amenity: 'parking', name: 'Example pass' }, ...at(20, 10) },
      { type: 'node' as const, id: 4, tags: { amenity: 'parking' }, lat: 10, lon: 10 },
    ];
    expect(carParks(t, els, 1100).map((p) => p.name)).toEqual(['Example low']);
  });
});

describe('lift systems: one per ski area, by its pistes and its stations in metres (#447)', () => {
  const t = terrainOf(syntheticRaster());
  /** A point `m` metres east of `p`. */
  const east = (p: LatLon, m: number): LatLon => ({ lat: p.lat, lon: p.lon + m / (111_320 * Math.cos((p.lat * Math.PI) / 180)) });
  const lift = (id: number, bottom: LatLon, top: LatLon): OsmElement => ({ type: 'way', id, tags: { aerialway: 'chair_lift', name: `Example Lift ${id}` }, geometry: [bottom, top] });
  const piste = (id: number, line: LatLon[]): OsmElement => ({ type: 'way', id, tags: { 'piste:type': 'downhill' }, geometry: line });
  const systems = (elements: OsmElement[]) => liftBases(t, liftsOf(t, elements), pisteLines(elements), S.loops).map((b) => b.places.map((p) => p.name));

  // the lower lift's top is about 390 m from the higher one's bottom, the bottoms about 520 m apart
  const lower = lift(1, at(20, 92), at(20, 70));
  const higher = lift(2, at(30, 78), at(30, 30));

  it('takes two lifts whose stations lie by one piste as one system: a run from the higher top down to the lower bottom', () => {
    expect(systems([lower, higher, piste(10, [at(30, 30), at(25, 60), at(20, 92)])])).toEqual([['Example Lift 1', 'Example Lift 2']]);
  });

  it('keeps them two systems without the piste', () => {
    expect(systems([lower, higher])).toEqual([['Example Lift 1'], ['Example Lift 2']]);
  });

  it('links a top 140 m from another’s bottom with no piste, and not one 170 m off: metres, not cells', () => {
    const below = lift(1, at(10, 92), at(10, 60));
    expect(systems([below, lift(2, east(at(10, 60), 140), at(40, 20))])).toEqual([['Example Lift 1', 'Example Lift 2']]);
    // four cells each way, about 170 m: linked by the old five-cell rule, not by 150 m
    expect(systems([below, lift(2, at(14, 56), at(40, 20))])).toEqual([['Example Lift 1'], ['Example Lift 2']]);
  });

  it('joins pistes 30 m apart into one network, not pistes 100 m apart', () => {
    // one lift's bottom at the foot of one piste; a second piste sets off `m` east of it, far from that bottom, to the
    // other lift's bottom: neither station is near the other's piste
    const beside = (m: number) => [
      lift(1, at(20, 90), at(5, 40)),
      lift(2, at(50, 65), at(60, 20)),
      piste(10, [at(20, 40), at(20, 90)]),
      piste(11, [east(at(20, 65), m), at(50, 65)]),
    ];
    expect(systems(beside(30))).toEqual([['Example Lift 1', 'Example Lift 2']]);
    expect(systems(beside(100))).toEqual([['Example Lift 1'], ['Example Lift 2']]);
  });
});

describe('liftTops (#345)', () => {
  const lift = (id: number, tags: Record<string, string>) => ({ type: 'way' as const, id, tags, geometry: [at(20, 90), at(20, 30)] });

  it('names a lift’s top "top of <its name>" from a real name tag, and a nameless one never after a tag’s value', () => {
    const t = terrainOf(syntheticRaster());
    const tops = liftTops(t, [lift(1, { aerialway: 'chair_lift', name: 'Example Chair' }), lift(2, { aerialway: 'yes' }), lift(3, { aerialway: 'drag_lift' })]);
    // the chair and the drag lift are tops runs start from (the `aerialway=yes` way is no ridden lift, #354); only the named one carries a name
    expect(tops.map((p) => p.name)).toEqual(['top of Example Chair', null]);
    expect(tops[0]!).toMatchObject(at(20, 30));
  });
});
