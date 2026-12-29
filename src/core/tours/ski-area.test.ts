import { describe, expect, it } from 'vitest';
import { cellAt, terrainOf } from './grid.ts';
import { TRAIL, buildMasks } from './masks.ts';
import { hasPiste, isPiste } from './osm.ts';
import { osmLayers } from './osm-layers.ts';
import { DEFAULT_TOURS as S } from './settings.ts';
import { at, syntheticRaster } from './synthetic.fixture.ts';
import type { OsmElement } from './types.ts';

// A ski area's boundary in OpenStreetMap (as Szrenica's "Example Ski Arena") is a closed way tagged
// landuse=winter_sports that also carries piste:type=downhill; a piste mapped as an area carries area=yes (#396).
const raster = syntheticRaster();
const t = terrainOf(raster);
const box = { w: raster.lon0, s: raster.lat0 - (raster.h - 1) * raster.dlat, e: raster.lon0 + (raster.w - 1) * raster.dlon, n: raster.lat0 };
const ring = (x0: number, y0: number, x1: number, y1: number) => [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)];
const boundary: OsmElement = { type: 'way', id: 1, tags: { landuse: 'winter_sports', name: 'Example Ski Arena', 'piste:type': 'downhill' }, geometry: ring(10, 10, 70, 80) };
const pisteArea: OsmElement = { type: 'way', id: 2, tags: { area: 'yes', name: 'Example Run', 'piste:type': 'downhill', 'piste:difficulty': 'advanced' }, geometry: ring(30, 20, 40, 60) };

describe('a ski area’s boundary is no piste (#396)', () => {
  it('isn’t a piste of any kind, though it carries piste:type; a piste mapped as an area still is', () => {
    expect(isPiste(boundary.tags!)).toBe(false);
    expect(hasPiste({ ...boundary.tags!, 'piste:type': 'skitour' }, 'skitour')).toBe(false);
    expect(isPiste(pisteArea.tags!)).toBe(true);
  });

  it('isn’t drawn on the map’s piste layer', () => {
    const pistes = osmLayers([boundary, pisteArea], box, S.lines.simplifyM, S.zones).filter((f) => f.properties.layer === 'piste');
    expect(pistes.map((f) => f.properties.name)).toEqual(['Example Run']);
  });

  it('isn’t a piste in the model’s trail mask: no way out or ride-out along it', () => {
    const m = buildMasks(t, [boundary, pisteArea], S.cover.corridorMinForestCells);
    expect(m.trail[cellAt(t, at(10, 50))]).not.toBe(TRAIL.piste);
    expect(m.trail[cellAt(t, at(30, 40))]).toBe(TRAIL.piste);
  });
});
