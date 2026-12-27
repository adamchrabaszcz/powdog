// What a tours file keeps of the model's box (#350): the spot's area grown by a margin (and around the pistes and
// lifts reaching into it, one step), then whole features, no chaining: a line, steep patch or park zone touching the
// area is kept complete, past its edge too; peaks and huts near it. The heat (`down`) loses its stretches along a
// mapped piste (everyone knows the piste is there) and on the flat (valley floors where the descents meet); a
// piece leaving a piste starts at the piste's edge. The loops' own lines are kept by `area-loops.ts`. No I/O.

import { type CellMask, cellOfLonLat, grownMask, inMask, lineEnters, lineTouches, markStrip, nearMask, ringTouches } from './area-mask.ts';
import { type Terrain, slopeAt } from './grid.ts';
import type { ToursSettings } from './settings.ts';
import type { ToursFeature } from './tours-file.ts';
import type { LonLat } from './types.ts';

/** The area grown by `marginM`, and by as much around each piste and lift line touching it as it was. */
export function withMargin(t: Terrain, area: CellMask, lines: LonLat[][], marginM: number): CellMask {
  const src = Uint8Array.from(area);
  for (const line of lines) if (lineTouches(t, area, line)) markStrip(t, src, line, 0);
  return grownMask(t, src, marginM);
}

/** The cells within `pisteM` of a mapped piste. */
export function pisteMask(t: Terrain, pistes: LonLat[][], pisteM: number): CellMask {
  const mask = new Uint8Array(t.n);
  for (const line of pistes) markStrip(t, mask, line, pisteM);
  return mask;
}

/** A heat line's pieces off the pistes and the flat, each of at least two points; a piece leaving a piste starts at its edge. */
export function heatPieces(t: Terrain, line: LonLat[], onPiste: CellMask, flatDeg: number): LonLat[][] {
  const dropped = (p: LonLat) => inMask(t, onPiste, p) || (cellOfLonLat(t, p) >= 0 && slopeAt(t, p[0], p[1]) < flatDeg);
  const pieces: LonLat[][] = [];
  let run: LonLat[] = [];
  const flush = () => {
    if (run.length >= 2) pieces.push(run);
    run = [];
  };
  line.forEach((p, k) => {
    if (dropped(p)) {
      // the piece runs on to the piste's edge
      if (run.length) run.push(p);
      flush();
      return;
    }
    if (!run.length && k > 0 && dropped(line[k - 1]!)) run.push(line[k - 1]!);
    run.push(p);
  });
  flush();
  return pieces;
}

/** A feature's lines: a LineString's one, a MultiLineString's all; none for other shapes. */
export function linesOf(f: ToursFeature): LonLat[][] {
  const g = f.geometry;
  if (g.type === 'LineString') return [g.coordinates as LonLat[]];
  if (g.type === 'MultiLineString') return g.coordinates as LonLat[][];
  return [];
}

const LINE_LAYERS = new Set(['trail', 'piste', 'skitour', 'lift']);

export interface KeepContext {
  /** The area with its margin (`withMargin`). */
  area: CellMask;
  /** Cells by a piste (`pisteMask`). */
  onPiste: CellMask;
  /** The park zones the kept loops cross, by OSM id. */
  loopZones: Set<string>;
}

/** The features the file keeps (the loops' own layers aren't passed here): whole, by whether they touch the area. */
export function keepInArea(t: Terrain, features: ToursFeature[], ctx: KeepContext, s: Pick<ToursSettings['area'], 'keepPlacesM'> & Pick<ToursSettings, 'heat'>): ToursFeature[] {
  const touches = (line: LonLat[]) => lineTouches(t, ctx.area, line);
  const kept = features.flatMap((f): ToursFeature[] => {
    const layer = f.properties.layer;
    if (layer === 'down') {
      const line = f.geometry.coordinates as LonLat[];
      if (!touches(line)) return [];
      return heatPieces(t, line, ctx.onPiste, s.heat.flatDeg).map((piece) => ({ ...f, geometry: { type: 'LineString', coordinates: piece } }));
    }
    if (LINE_LAYERS.has(layer)) return linesOf(f).some(touches) ? [f] : [];
    if (layer === 'steep') {
      // each class stays, drawn or empty (steep slopes are never hidden in the area), with its patches touching it
      const polys = (f.geometry.coordinates as LonLat[][][]).filter((poly) => ringTouches(t, ctx.area, poly[0]!));
      return [{ ...f, geometry: { ...f.geometry, coordinates: polys } }];
    }
    // park zones go last, once the lines they might hold are known
    if (layer === 'park-zone') return [f];
    if (layer === 'peak' || layer === 'hut') return nearMask(t, ctx.area, f.geometry.coordinates as LonLat, s.keepPlacesM) ? [f] : [];
    return [f];
  });
  // a park zone is never hidden where the map draws anything: it touches the area, a kept loop crosses it, or a line
  // kept whole runs into it past the area's edge
  const keptLines = kept.filter((f) => f.properties.layer === 'down' || LINE_LAYERS.has(f.properties.layer)).flatMap(linesOf);
  return kept.filter((f) => {
    if (f.properties.layer !== 'park-zone') return true;
    const polys = f.geometry.coordinates as LonLat[][][];
    return (
      ctx.loopZones.has(f.properties.osm as string) ||
      polys.some((poly) => ringTouches(t, ctx.area, poly[0]!)) ||
      polys.some((poly) => keptLines.some((line) => lineEnters(t, line, poly)))
    );
  });
}
