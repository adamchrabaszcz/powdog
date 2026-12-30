import { describe, expect, it } from 'vitest';
import { toursQuery } from './osm-query.ts';

const BOX = { s: 49.5, w: 19.2, n: 49.6, e: 19.4 };

describe('toursQuery', () => {
  it('asks for every layer in the box with its geometry, in one query', () => {
    const q = toursQuery(BOX);
    expect(q).toContain(`(${BOX.s},${BOX.w},${BOX.n},${BOX.e})`);
    expect(q).toMatch(/^\[out:json\]\[timeout:\d+\];/);
    expect(q.trim().endsWith('out geom;')).toBe(true);
    for (const part of ['"aerialway"', '"piste:type"', '"disused:piste:type"', '"route"', '"highway"', '"landuse"', '"natural"="peak"', '"amenity"="parking"', '"amenity"="shelter"', '"tourism"', '"boundary"', '"leisure"="nature_reserve"', '"waterway"'])
      expect(q, part).toContain(part);
    expect(q.match(/out geom;/g)).toHaveLength(1);
  });

  it('asks for named settlements once, for a loop’s bottom (#426): the ridge’s named localities with them', () => {
    const q = toursQuery(BOX);
    expect(q).toContain(`node["place"~"^(village|hamlet|locality|isolated_dwelling)$"]["name"](${BOX.s},${BOX.w},${BOX.n},${BOX.e});`);
    expect(q.match(/"place"/g)).toHaveLength(1);
  });
});
