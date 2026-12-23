import { describe, expect, it } from 'vitest';
import { DEFAULT_SPOT_VERIFY } from './settings.ts';
import { joinRings, overpassQuery, parseOverpass } from './overpass.ts';

const p = { lat: 49.5, lon: 19.3 };
const square = (x: number, y: number, d = 0.01) => [
  { lat: y, lon: x },
  { lat: y, lon: x + d },
  { lat: y + d, lon: x + d },
  { lat: y + d, lon: x },
  { lat: y, lon: x },
];

describe('overpassQuery (#273)', () => {
  it('asks once for the areas at the point, the base candidates, the pistes and the land cover, with a timeout', () => {
    const q = overpassQuery(p, { base: true, pistes: true }, DEFAULT_SPOT_VERIFY);
    expect(q.startsWith('[out:json][timeout:25];\nis_in(49.5,19.3)->.in;\narea.in["boundary"~"^(national_park|protected_area)$"];')).toBe(true);
    expect(q).toContain('node(around:8000,49.5,19.3)["highway"="trailhead"]');
    expect(q).toContain('nwr(around:8000,49.5,19.3)["amenity"="parking"]');
    expect(q).toContain('node(around:8000,49.5,19.3)["place"~"^(village|hamlet|town)$"]');
    expect(q).toContain('way(around:3000,49.5,19.3)["piste:type"="downhill"];');
    expect(q).toContain('way(around:1000,49.5,19.3)["natural"~"^(scree|bare_rock|glacier|scrub|grassland|heath)$"]');
    expect(q).toContain('relation(around:1000,49.5,19.3)["landuse"~"^(meadow|grass)$"]');
  });

  it('leaves out the base candidates when LiftRadar gives the base, and the pistes for a touring spot', () => {
    const q = overpassQuery(p, { base: false, pistes: false }, DEFAULT_SPOT_VERIFY);
    expect(q).not.toContain('trailhead');
    expect(q).not.toContain('(around:3000');
  });
});

describe('parseOverpass (#273)', () => {
  it('reads areas by their OSM object, bases with a centre, pistes as lines and land cover as polygons', () => {
    const data = parseOverpass({
      elements: [
        { type: 'area', id: 3_613_441_207, tags: { boundary: 'protected_area', name: 'Example Park' } },
        { type: 'area', id: 2_400_000_042, tags: { boundary: 'national_park' } },
        { type: 'node', id: 1, lat: 49.49, lon: 19.31, tags: { place: 'hamlet', name: 'Example Hamlet' } },
        { type: 'way', id: 2, center: { lat: 49.48, lon: 19.3 }, tags: { amenity: 'parking' } },
        { type: 'way', id: 3, geometry: [{ lat: 49.5, lon: 19.3 }, { lat: 49.49, lon: 19.3 }], tags: { 'piste:type': 'downhill' } },
        { type: 'way', id: 4, geometry: square(19.29, 49.49), tags: { natural: 'scree' } },
        { type: 'way', id: 5, geometry: square(19.29, 49.49), tags: { 'piste:type': 'downhill', area: 'yes' } },
        { type: 'node', id: 6, lat: 49.4, lon: 19.3, tags: { amenity: 'bench' } },
      ],
    });
    expect(data!.areas).toEqual([
      { ref: 'relation/13441207', name: 'Example Park' },
      { ref: 'way/42', name: 'way/42' },
    ]);
    expect(data!.bases).toEqual([
      { ref: 'node/1', kind: 'hamlet', name: 'Example Hamlet', lat: 49.49, lon: 19.31 },
      { ref: 'way/2', kind: 'parking', name: null, lat: 49.48, lon: 19.3 },
    ]);
    expect(data!.pistes.map((w) => w.ref)).toEqual(['way/3']);
    expect(data!.cover.map((c) => [c.ref, c.cover])).toEqual([
      ['way/4', 'rock'],
      ['way/5', 'piste'],
    ]);
  });

  it('assembles a multipolygon from split member ways, its inner rings as holes', () => {
    const [a, b] = [square(19.0, 49.0, 0.1).slice(0, 3), square(19.0, 49.0, 0.1).slice(2)];
    const data = parseOverpass({
      elements: [
        {
          type: 'relation',
          id: 9,
          tags: { natural: 'glacier' },
          members: [
            { type: 'way', role: 'outer', geometry: a },
            { type: 'way', role: 'outer', geometry: [...b].reverse() },
            { type: 'way', role: 'inner', geometry: square(19.04, 49.04, 0.02) },
          ],
        },
      ],
    });
    expect(data!.cover).toHaveLength(1);
    expect(data!.cover[0]!.polygons).toHaveLength(1);
    expect(data!.cover[0]!.polygons[0]).toHaveLength(2);
  });

  it('is null for an answer that isn’t Overpass’s', () => {
    expect(parseOverpass({ remark: 'runtime error' })).toBeNull();
    expect(parseOverpass('<html>')).toBeNull();
  });
});

describe('joinRings', () => {
  it('drops a piece that never closes', () => {
    expect(joinRings([[[0, 0], [1, 0], [1, 1]]])).toEqual([]);
  });
});
