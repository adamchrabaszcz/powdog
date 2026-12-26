// One spot's tours file (#337, ADR 0024, decision 8): a GeoJSON FeatureCollection with a `meta` header (the spot,
// when it was built, the OpenStreetMap data's date, the method and settings, the sources and their credits) and the
// features the map draws, each with its `layer` and `source`: the bases and their loops (descent, ride-out, way up,
// the other runs), the massif's ways down, the steep slopes, and OpenStreetMap's layers. No I/O: the command line
// fetches, calls `buildToursFile`, checks it with `validateToursFile` and writes it.

import type { RegionFeed } from '../avalanche-region.ts';
import type { DogRules } from '../spot-verify/dogs.ts';
import { OSM_CREDIT } from '../spot-verify/overpass.ts';
import type { AvalancheRegion } from '../spots.ts';
import { besidePieces } from './beside.ts';
import { avalancheOf, aspects, nameNear, steepestDeg, zonesCrossed } from './facts.ts';
import { chaikinLine, finishLine2d, lengthM, round5 } from './geometry.ts';
import { type Terrain, cellLonLat, heightAt, latOf, lonOf, slopeAt } from './grid.ts';
import { mainDescent } from './merge-loop.ts';
import { type ModelResult, runModel } from './model.ts';
import { osmLayers, parkZones } from './osm-layers.ts';
import { DEFAULT_TOURS, type ToursSettings, settingsHash } from './settings.ts';
import { cornerLonLat, steepPolygons } from './steep.ts';
import { type FinishedTrack, type Track, finishTrack, trackOf } from './track.ts';
import type { Box, LonLat, OsmElement, Raster } from './types.ts';

/** Every layer a tours file may hold: the names the spot page reads (#338). */
export const TOURS_LAYERS = ['base', 'loop-main', 'loop-out', 'loop-up', 'runs', 'down', 'steep', 'lift', 'piste', 'skitour', 'trail', 'peak', 'hut', 'park-zone'] as const;
export type ToursLayer = (typeof TOURS_LAYERS)[number];
/** The layers whose lines carry heights and a grade per point. */
export const TRACK_LAYERS: readonly ToursLayer[] = ['loop-main', 'loop-out', 'loop-up', 'runs'];

export const MODELLED = 'modelled from terrain, not ridden tracks';
export const MODEL_SOURCE = 'modelled from terrain (Copernicus GLO-30), not ridden tracks';
export const STEEP_SOURCE = 'slope from Copernicus GLO-30 heights';
export const COPERNICUS_CREDIT = 'Copernicus GLO-30 heights: © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA';
export const SOURCES = [
  { name: 'OpenStreetMap', licence: 'ODbL 1.0', url: 'https://www.openstreetmap.org/copyright', credit: OSM_CREDIT },
  { name: 'Copernicus GLO-30', licence: 'Copernicus DEM licence', url: 'https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model', credit: COPERNICUS_CREDIT },
];
export const ATTRIBUTION = `Map data ${OSM_CREDIT}; ${COPERNICUS_CREDIT}. Tours ${MODELLED}.`;

export interface ToursMeta {
  spot: string;
  /** When the file was built, UTC ISO. */
  built: string;
  /** The OpenStreetMap data's date (Overpass's `timestamp_osm_base`), UTC ISO. */
  osmDate: string;
  method: string;
  settingsHash: string;
  sources: typeof SOURCES;
  attribution: string;
  modelled: string;
}

export interface ToursFeature {
  type: 'Feature';
  properties: { layer: ToursLayer; source: string; [key: string]: unknown };
  geometry: { type: string; coordinates: unknown };
}

export interface ToursFile {
  type: 'FeatureCollection';
  meta: ToursMeta;
  features: ToursFeature[];
}

export interface ToursInput {
  spot: { id: string; lat: number; lon: number; avalanche: AvalancheRegion | null };
  /** The spot's area (`areaBox`); OpenStreetMap's layers are kept where they reach into it. */
  box: Box;
  /** Heights over the area (`mosaic` of the tiles it spans). */
  raster: Raster;
  /** OpenStreetMap's elements in the area, as Overpass gives them (`out geom`). */
  elements: OsmElement[];
  osmDate: string;
  built: string;
  /** config/dog-rules.json. */
  dogRules: DogRules;
  /** The EAWS region files and the day to read them on; without them a loop takes the spot's own region. */
  regions?: { feeds: RegionFeed[]; date: string };
}

const feature = (layer: ToursLayer, source: string, geometry: ToursFeature['geometry'], props: Record<string, unknown> = {}): ToursFeature => ({
  type: 'Feature',
  properties: { layer, source, ...props },
  geometry,
});

const lineString = (f: FinishedTrack) => ({ type: 'LineString', coordinates: f.coordinates });
const cellsLine = (t: Terrain, cells: number[]): [number, number][] => chaikinLine(cells.map((c) => cellLonLat(t, c)));
const flat = (track: Track): LonLat[] => track.points.map(([lon, lat]) => [lon, lat]);

/** Metres of a track over each steep class (cumulative: over 30° includes over 35°), by the terrain under it. */
export function steepMetres(t: Terrain, track: Track, classes: number[]): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(classes.map((c) => [String(c), 0]));
  const pts = track.points;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1]!;
    const b = pts[k]!;
    const slope = slopeAt(t, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
    const m = lengthM([a, b]);
    for (const c of classes) if (slope >= c) out[String(c)] = out[String(c)]! + m;
  }
  for (const c of classes) out[String(c)] = Math.round(out[String(c)]!);
  return out;
}

function loopFeatures(model: ModelResult, input: ToursInput, s: ToursSettings, zones: ReturnType<typeof parkZones>): ToursFeature[] {
  const t = model.terrain;
  const tol = s.lines.simplifyM;
  const out: ToursFeature[] = [];
  model.loops.forEach((loop, id) => {
    const ids = { loop: id, base: id, mode: loop.mode };
    const base = loop.base;
    const baseName = loop.mode === 'lift' ? base.name : (base.places[loop.busiestPlace]?.name ?? null);
    out.push(
      feature('base', MODEL_SOURCE, { type: 'Point', coordinates: [round5(base.lon), round5(base.lat)] }, { id, mode: loop.mode, name: baseName, ele: Math.round(heightAt(t, base.lon, base.lat)) }),
    );
    const rideOut = loop.out.length >= 2 ? trackOf(t, cellsLine(t, loop.out), s.lines) : null;
    const outStart: [number, number] = loop.out.length ? cellLonLat(t, loop.out[0]!) : [base.lon, base.lat];
    const main = trackOf(t, mainDescent(t, loop.lines, outStart, s.mainLine), s.lines);
    const ups = loop.ups.map((cells) => trackOf(t, cellsLine(t, cells), s.lines));
    const topAt = { lon: lonOf(t, loop.top % t.w), lat: latOf(t, Math.floor(loop.top / t.w)) };
    const mainFlat = flat(main);
    const mainLine = finishTrack(main, tol);
    out.push(
      feature('loop-main', MODEL_SOURCE, lineString(mainLine), {
        ...ids,
        grade: mainLine.grade,
        runs: loop.runs,
        top: { name: nameNear(topAt, model.places, s.facts.topNameWithinM), ele: Math.round(t.z[loop.top]!) },
        gainM: Math.round(t.z[loop.top]! - t.z[loop.topRoot]!),
        lengthM: Math.round(lengthM(main.points) + (rideOut ? lengthM(rideOut.points) : 0) + ups.reduce((a, u) => a + lengthM(u.points), 0)),
        descentM: Math.round(lengthM(main.points)),
        rideOutM: loop.rideOutM,
        steepestDeg: steepestDeg(t, mainFlat),
        aspects: aspects(t, mainFlat, s.facts.aspectMinShare),
        zones: zonesCrossed([mainFlat, ...(rideOut ? [flat(rideOut)] : []), ...ups.map(flat)], zones, input.dogRules),
        avalanche: avalancheOf(topAt, input.spot.avalanche, input.regions),
      }),
    );
    if (rideOut) {
      const f = finishTrack(rideOut, tol);
      out.push(feature('loop-out', MODEL_SOURCE, lineString(f), { ...ids, grade: f.grade }));
    }
    for (const up of ups)
      for (const piece of besidePieces(up.points, rideOut?.points ?? [], s.beside)) {
        const f = finishTrack(up, tol, piece.from, piece.to);
        out.push(feature('loop-up', MODEL_SOURCE, lineString(f), { ...ids, beside: piece.beside, grade: f.grade }));
      }
    for (const line of loop.lines) {
      const track = trackOf(t, cellsLine(t, line.cells), s.lines);
      const f = finishTrack(track, tol);
      out.push(feature('runs', MODEL_SOURCE, lineString(f), { ...ids, runs: line.runs, steepM: steepMetres(t, track, s.steep.classesDeg), grade: f.grade }));
    }
  });
  return out;
}

function downFeatures(model: ModelResult, tol: number): ToursFeature[] {
  const t = model.terrain;
  return model.down.map((l) =>
    feature('down', MODEL_SOURCE, { type: 'LineString', coordinates: finishLine2d(cellsLine(t, l.cells), tol) }, { runs: l.runs, top: model.peaks[l.top]?.id ?? null }),
  );
}

/** A smoothed steep ring simplified and rounded; kept whole when that would leave it fewer than four points. */
function steepRing(t: Terrain, ring: [number, number][], tol: number): [number, number][] {
  const lonLat = ring.map((p) => cornerLonLat(t, p));
  const r = finishLine2d(lonLat, tol);
  return r.length >= 4 ? r : lonLat.map(([lon, lat]) => [round5(lon), round5(lat)]);
}

function steepFeatures(t: Terrain, s: ToursSettings): ToursFeature[] {
  return s.steep.classesDeg.map((deg) =>
    feature(
      'steep',
      STEEP_SOURCE,
      { type: 'MultiPolygon', coordinates: steepPolygons(t, deg, s.steep.closingCells, s.steep.smoothPasses).map((poly) => poly.map((r) => steepRing(t, r, s.lines.simplifyM))) },
      { deg },
    ),
  );
}

/** The file from the model's result: the model runs once in `buildToursFile`; tests can pass a smaller one. */
export function assembleToursFile(model: ModelResult, input: ToursInput, s: ToursSettings = DEFAULT_TOURS): ToursFile {
  const zones = parkZones(input.elements, s.zones);
  const features: ToursFeature[] = [
    ...loopFeatures(model, input, s, zones),
    ...downFeatures(model, s.lines.simplifyM),
    ...steepFeatures(model.terrain, s),
    ...osmLayers(input.elements, input.box, s.lines.simplifyM, s.zones),
  ];
  return {
    type: 'FeatureCollection',
    meta: {
      spot: input.spot.id,
      built: input.built,
      osmDate: input.osmDate,
      method: s.method,
      settingsHash: settingsHash(s),
      sources: SOURCES,
      attribution: ATTRIBUTION,
      modelled: MODELLED,
    },
    features,
  };
}

/** One spot's tours file. A spot with no base that makes a loop gets one too, without base and loop layers. */
export function buildToursFile(input: ToursInput, s: ToursSettings = DEFAULT_TOURS): ToursFile {
  return assembleToursFile(runModel(input.raster, input.elements, s), input, s);
}
