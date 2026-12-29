// The OpenStreetMap layers the map draws itself (#337, decision 8): lifts, pistes, ski-touring routes, trails
// (paths, tracks and marked hiking routes in their colour), peaks, huts and park zones, each in the area, simplified
// and rounded, credited to OpenStreetMap. Forest and meadows stay out: the base maps have them. No I/O.

import { inPolygon } from '../avalanche-region.ts';
import { type ParkZone } from './facts.ts';
import { finishLine2d, round5 } from './geometry.ts';
import {
  TRAIL_COLOUR_HEX,
  isHikingRoute,
  isHut,
  type ZoneClasses,
  isPathOrTrack,
  isPeak,
  isPiste,
  isRiddenLift,
  isSkitour,
  lineOf,
  memberLines,
  osmRef,
  parkZoneRule,
  pointOf,
  ringsOf,
  tagsOf,
  trailColour,
} from './osm.ts';
import type { Box, LonLat, OsmElement } from './types.ts';

export const OSM_LAYER_SOURCE = 'OpenStreetMap (ODbL)';

export type OsmLayer = 'lift' | 'piste' | 'skitour' | 'trail' | 'peak' | 'hut' | 'park-zone';

export interface OsmFeature {
  type: 'Feature';
  properties: { layer: OsmLayer; source: string; [key: string]: unknown };
  geometry:
    | { type: 'Point'; coordinates: [number, number] }
    | { type: 'LineString'; coordinates: [number, number][] }
    | { type: 'MultiLineString'; coordinates: [number, number][][] }
    | { type: 'MultiPolygon'; coordinates: [number, number][][][] };
}

const inBox = (box: Box, [lon, lat]: LonLat) => lon >= box.w && lon <= box.e && lat >= box.s && lat <= box.n;
const touches = (box: Box, line: LonLat[]) => line.some((p) => inBox(box, p));

/** A peak's height from its `ele` tag (metres; "1557 m", "1557,4"), else null. */
export function eleOf(tag: string | undefined): number | null {
  const m = (tag ?? '').replace(',', '.').match(/^\s*(-?\d+(?:\.\d+)?)/);
  return m ? Math.round(Number(m[1])) : null;
}

/** Park zones (`parkZoneRule`) as polygons, each outer ring with the inner rings inside it as its holes. */
export function parkZones(elements: OsmElement[], classes: ZoneClasses): ParkZone[] {
  return elements.flatMap((el) => {
    const t = tagsOf(el);
    const rule = el.type === 'node' ? null : parkZoneRule(t, classes);
    if (!rule) return [];
    const { outer, inner } = ringsOf(el);
    const polygons = outer.map((o) => [o, ...inner.filter((i) => inPolygon(i[0]![0], i[0]![1], [o]))]);
    return polygons.length ? [{ osm: osmRef(el), name: t.name ?? null, protectionTitle: t.protection_title ?? null, rule, polygons }] : [];
  });
}

function boxOf(rings: LonLat[][]): Box {
  const box = { w: Infinity, s: Infinity, e: -Infinity, n: -Infinity };
  for (const r of rings)
    for (const [lon, lat] of r) {
      box.w = Math.min(box.w, lon);
      box.e = Math.max(box.e, lon);
      box.s = Math.min(box.s, lat);
      box.n = Math.max(box.n, lat);
    }
  return box;
}

const overlaps = (a: Box, b: Box) => a.w <= b.e && b.w <= a.e && a.s <= b.n && b.s <= a.n;

/** A ring simplified and rounded; kept whole when that would leave it fewer than four points. */
function finishRing(ring: LonLat[], tolM: number): [number, number][] {
  const r = finishLine2d(ring, tolM);
  return r.length >= 4 ? r : ring.map(([lon, lat]) => [round5(lon), round5(lat)]);
}

export function osmLayers(elements: OsmElement[], box: Box, tolM: number, classes: ZoneClasses): OsmFeature[] {
  const out: OsmFeature[] = [];
  const line = (layer: OsmLayer, l: LonLat[], props: Record<string, unknown>) => {
    if (l.length >= 2 && touches(box, l)) out.push({ type: 'Feature', properties: { layer, source: OSM_LAYER_SOURCE, ...props }, geometry: { type: 'LineString', coordinates: finishLine2d(l, tolM) } });
  };
  for (const el of elements) {
    const t = tagsOf(el);
    if (el.type === 'way' && el.geometry) {
      const l = lineOf(el.geometry);
      if (isSkitour(t)) line('skitour', l, { name: t.name ?? null, difficulty: t['piste:difficulty'] ?? null });
      else if (isPiste(t)) line('piste', l, { name: t.name ?? null, difficulty: t['piste:difficulty'] ?? null });
      else if (isRiddenLift(t)) line('lift', l, { name: t.name ?? null, kind: t.aerialway });
      else if (isPathOrTrack(t)) line('trail', l, { kind: t.highway, name: t.name ?? null });
    }
    if (isHikingRoute(el)) {
      const lines = memberLines(el)
        .filter((l) => l.length >= 2 && touches(box, l))
        .map((l) => finishLine2d(l, tolM));
      const colour = trailColour(t);
      if (lines.length)
        out.push({
          type: 'Feature',
          properties: { layer: 'trail', source: OSM_LAYER_SOURCE, kind: 'hiking', name: t.name ?? null, colour: colour ? TRAIL_COLOUR_HEX[colour] : null },
          geometry: { type: 'MultiLineString', coordinates: lines },
        });
    }
    if (isPeak(el) && t.name) {
      const p = pointOf(el);
      if (p && inBox(box, [p.lon, p.lat]))
        out.push({ type: 'Feature', properties: { layer: 'peak', source: OSM_LAYER_SOURCE, id: osmRef(el), name: t.name, ele: eleOf(t.ele) }, geometry: { type: 'Point', coordinates: [round5(p.lon), round5(p.lat)] } });
    }
    if (isHut(t) && t.name) {
      const p = pointOf(el);
      if (p && inBox(box, [p.lon, p.lat])) out.push({ type: 'Feature', properties: { layer: 'hut', source: OSM_LAYER_SOURCE, name: t.name }, geometry: { type: 'Point', coordinates: [round5(p.lon), round5(p.lat)] } });
    }
  }
  // park zones drawn hatched, never hidden (ADR 0024): every polygon reaching into the area, even one around it all
  for (const z of parkZones(elements, classes)) {
    const polys = z.polygons.filter((p) => overlaps(boxOf(p), box));
    if (polys.length)
      out.push({
        type: 'Feature',
        properties: { layer: 'park-zone', source: OSM_LAYER_SOURCE, osm: z.osm, name: z.name, protection_title: z.protectionTitle, rule: z.rule },
        geometry: { type: 'MultiPolygon', coordinates: polys.map((p) => p.map((r) => finishRing(r, tolM))) },
      });
  }
  return out;
}
