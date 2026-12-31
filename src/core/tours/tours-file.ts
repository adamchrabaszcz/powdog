// One spot's tours file (#337, ADR 0024, decision 8): a GeoJSON FeatureCollection with a `meta` header (the spot,
// when it was built, the OpenStreetMap data's date, the method and settings, the sources and their credits) and the
// features the map draws, each with its `layer` and `source`: the bases and their loops (descent, ride-out, way up),
// the massif's ways down, the steep slopes, and OpenStreetMap's layers. Only the spot's own ski area is kept (#350):
// its start (`area-start.ts`), the lifts draining into it (`area-lifts.ts`), the loops that belong (`area-loops.ts`,
// renumbered from 0) and the features touching it (`area-keep.ts`). No I/O: the command line fetches, calls
// `buildToursFile`, checks it with `validateToursFile` and writes it.

import type { RegionFeed } from '../avalanche-region.ts';
import type { DogRules } from '../spot-verify/dogs.ts';
import { OSM_CREDIT } from '../spot-verify/overpass.ts';
import type { AvalancheRegion } from '../spots.ts';
import type { LastNames } from '../tours-names.ts';
import { keepInArea, linesOf, pisteMask, withMargin } from './area-keep.ts';
import { liftArea } from './area-lifts.ts';
import type { CellMask } from './area-mask.ts';
import { loopShape, loopsInArea } from './area-loops.ts';
import { type AreaSpot, type PeakAt, areaStart, pointAtTop } from './area-start.ts';
import { liftsOf } from './bases.ts';
import { besidePieces } from './beside.ts';
import { avalancheOf, aspects, bottomName, descentStart, nameNearLine, rideOutTrail, steepestDeg, streamNear, zonesCrossed } from './facts.ts';
import { chaikinLine, finishLine2d, lengthM, round5 } from './geometry.ts';
import { type Terrain, cellLonLat, heightAt, latOf, lonOf } from './grid.ts';
import { carriedNames, descentSide, loopName, numberedNames } from './loop-names.ts';
import { type Loop, basePointOf } from './loops.ts';
import { type ModelResult, runModel } from './model.ts';
import { osmLayers, parkZones } from './osm-layers.ts';
import { DEFAULT_TOURS, type ToursSettings, settingsHash } from './settings.ts';
import { cornerLonLat, steepPolygons } from './steep.ts';
import { type FinishedTrack, type Track, finishTrack, trackOf } from './track.ts';
import type { Box, LonLat, OsmElement, Raster } from './types.ts';

/** Every layer a tours file may hold: the names the spot page reads (#338). */
export const TOURS_LAYERS = ['base', 'loop-main', 'loop-out', 'loop-up', 'down', 'steep', 'lift', 'piste', 'skitour', 'trail', 'peak', 'hut', 'park-zone'] as const;
export type ToursLayer = (typeof TOURS_LAYERS)[number];
/** The layers whose lines carry heights and a grade per point. */
export const TRACK_LAYERS: readonly ToursLayer[] = ['loop-main', 'loop-out', 'loop-up'];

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
  /** The box the file was built on (`input.box`): the map fades out towards its edge, where the model stops (#346). */
  box: Box;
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
  /** The catalogue spot: its point, top height (m a.s.l.) and lifts find its own ski area. */
  spot: AreaSpot & { id: string; avalanche: AvalancheRegion | null };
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
  /** The spot's loops in its live build, from config/tours-names.json (#443): a loop whose line comes back keeps its name. */
  lastNames?: LastNames | null;
}

const feature = (layer: ToursLayer, source: string, geometry: ToursFeature['geometry'], props: Record<string, unknown> = {}): ToursFeature => ({
  type: 'Feature',
  properties: { layer, source, ...props },
  geometry,
});

const lineString = (f: FinishedTrack) => ({ type: 'LineString', coordinates: f.coordinates });
const cellsLine = (t: Terrain, cells: number[]): [number, number][] => chaikinLine(cells.map((c) => cellLonLat(t, c)));
const flat = (track: Track): LonLat[] => track.points.map(([lon, lat]) => [lon, lat]);

/** Where a loop's top is: its cell's centre. */
const topAtOf = (t: Terrain, loop: Loop) => ({ lon: lonOf(t, loop.top % t.w), lat: latOf(t, Math.floor(loop.top / t.w)) });

/**
 * The given loops' features, numbered in their order from 0: `base` by its `id`, its lines by `loop` and `base`; each
 * `loop-main` named after its top, its bottom, the side and the stream it goes down; where the file's loops share a
 * name, by the trail each one's ride-out follows, then numbered by position (#384, #426); a loop whose line comes
 * back from the live build (`lastNames`) keeps the name it had there (#443).
 */
function loopFeatures(model: ModelResult, loops: Loop[], input: ToursInput, s: ToursSettings, zones: ReturnType<typeof parkZones>): ToursFeature[] {
  const t = model.terrain;
  const tol = s.lines.simplifyM;
  const out: ToursFeature[] = [];
  // names from what stays between rebuilds (#426): the top along the descent's first metres, the bottom by the base
  const tops = loops.map((loop) => ({ name: nameNearLine(descentStart(loop.main, s.facts.topSpanM), model.places, s.facts.topNameWithinM), ele: Math.round(t.z[loop.top]!) }));
  // a lift loop's bottom is looked for around the station it ends at (#447)
  const bottoms = loops.map((loop, k) => bottomName({ ...loop.base, ...basePointOf(loop) }, model.places, s.facts.bottomNameWithinM, tops[k]!.name));
  const toNumber = loops.map((loop, id) => ({
    name: loopName(tops[id]!, bottoms[id]!, descentSide(loop.main), streamNear(loop.main, model.streams, s.facts.viaWithinM)),
    at: loop.main[0]!,
    trail: rideOutTrail(loop.out.map((c) => cellLonLat(t, c)), model.routes, s.facts.trailWithinM),
    mode: loop.mode,
  }));
  const ruleNames = numberedNames(toNumber);
  // a loop whose line comes back from the live build keeps the name it had there (#443); `stem`: the name before
  // numberedNames numbered it (a number goes on the plain name, without the trail)
  const numbered = (id: number) => ruleNames[id] !== toNumber[id]!.name && !ruleNames[id]!.startsWith(`${toNumber[id]!.name} · `);
  const names = carriedNames(
    loops.map((loop, id) => ({ mode: loop.mode, line: loop.main, runs: loop.runs, name: ruleNames[id]!, ...(numbered(id) && { stem: toNumber[id]!.name }) })),
    input.lastNames ?? null,
    s.loops,
  );
  loops.forEach((loop, id) => {
    const ids = { loop: id, base: id, mode: loop.mode };
    // split: the base's point, named after its busiest car park; lift: the bottom station the loop ends at (#447)
    const baseName = loop.base.places[loop.busiestPlace]?.name ?? null;
    const at = basePointOf(loop);
    out.push(feature('base', MODEL_SOURCE, { type: 'Point', coordinates: [round5(at.lon), round5(at.lat)] }, { id, mode: loop.mode, name: baseName, ele: Math.round(heightAt(t, at.lon, at.lat)) }));
    const rideOut = loop.out.length >= 2 ? trackOf(t, cellsLine(t, loop.out), s.lines) : null;
    const main = trackOf(t, loop.main, s.lines);
    // the one way up, from the base to the descent's first point
    const up = loop.up.length >= 2 ? trackOf(t, [...cellsLine(t, loop.up), loop.main[0]!], s.lines) : null;
    const mainFlat = flat(main);
    const mainLine = finishTrack(main, tol);
    out.push(
      feature('loop-main', MODEL_SOURCE, lineString(mainLine), {
        ...ids,
        grade: mainLine.grade,
        runs: loop.runs,
        name: names[id]!.name,
        // the side the name says (#443), up to 67.5° off the line: never an aspect (`aspects` is). The names file keeps
        // it, so a carried name is never kept past a turn
        nameSide: names[id]!.side,
        top: tops[id],
        // a lift loop's descent may start a little below the lift's top station (#398): no climb, never a negative one
        gainM: Math.max(0, Math.round(t.z[loop.top]! - t.z[loop.topRoot]!)),
        lengthM: Math.round(lengthM(main.points) + (rideOut ? lengthM(rideOut.points) : 0) + (up ? lengthM(up.points) : 0)),
        descentM: Math.round(lengthM(main.points)),
        rideOutM: loop.rideOutM,
        steepestDeg: steepestDeg(t, mainFlat, s.facts.steepStretchM, main.grade, s.steep.classesDeg),
        aspects: aspects(t, mainFlat, s.facts.aspectMinShare),
        zones: zonesCrossed([mainFlat, ...(rideOut ? [flat(rideOut)] : []), ...(up ? [flat(up)] : [])], zones, input.dogRules),
        avalanche: avalancheOf(topAtOf(t, loop), input.spot.avalanche, input.regions),
      }),
    );
    if (rideOut) {
      const f = finishTrack(rideOut, tol);
      out.push(feature('loop-out', MODEL_SOURCE, lineString(f), { ...ids, grade: f.grade }));
    }
    if (up)
      for (const piece of besidePieces(up.points, [rideOut?.points ?? [], main.points], s.beside)) {
        const f = finishTrack(up, tol, piece.from, piece.to);
        out.push(feature('loop-up', MODEL_SOURCE, lineString(f), { ...ids, beside: piece.beside, grade: f.grade }));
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

const ofLayer = (features: ToursFeature[], layer: ToursLayer) => features.filter((f) => f.properties.layer === layer);

/** The spot's own ski area before its margin, and the model's loops that belong to it, in their order. */
function spotArea(model: ModelResult, input: ToursInput, osm: ToursFeature[], s: ToursSettings): { loops: Loop[]; area: CellMask } {
  const t = model.terrain;
  const lifts = liftsOf(t, input.elements);
  const peaks: PeakAt[] = ofLayer(osm, 'peak').map((f) => ({ at: f.geometry.coordinates as LonLat, ele: (f.properties.ele as number | null) ?? null }));
  const start = areaStart(t, input.spot, lifts, peaks, s.area);
  const lift = liftArea(t, lifts, start, s.area);
  const shapes = model.loops.map((loop) => loopShape(t, loop));
  const picked = loopsInArea(
    t,
    shapes,
    {
      liftMask: lift.mask,
      joinedBottoms: lift.joined.map((k) => [lifts[k]!.bottomAt.lon, lifts[k]!.bottomAt.lat]),
      liftTops: lifts.map((l) => [l.topAt.lon, l.topAt.lat]),
      start,
      tops: (input.spot.tourTops ?? []).map((p) => [p.lon, p.lat]),
      point: [input.spot.lon, input.spot.lat],
      village: !pointAtTop(t, input.spot, s.area),
      spotLifts: input.spot.lifts,
    },
    s.area,
  );
  return { loops: picked.kept.map((k) => model.loops[k]!), area: picked.mask };
}

/** The file from the model's result: the model runs once in `buildToursFile`; tests can pass a smaller one. */
export function assembleToursFile(model: ModelResult, input: ToursInput, s: ToursSettings = DEFAULT_TOURS): ToursFile {
  const t = model.terrain;
  const zones = parkZones(input.elements, s.zones);
  const osm: ToursFeature[] = osmLayers(input.elements, input.box, s.lines.simplifyM, s.zones);
  const { loops, area } = spotArea(model, input, osm, s);
  const loopLayers = loopFeatures(model, loops, input, s, zones);
  const loopZones = new Set(ofLayer(loopLayers, 'loop-main').flatMap((f) => (f.properties.zones as { osm: string }[]).map((z) => z.osm)));
  const kept = keepInArea(
    t,
    [...downFeatures(model, s.lines.simplifyM), ...steepFeatures(t, s), ...osm],
    {
      area: withMargin(t, area, [...ofLayer(osm, 'piste'), ...ofLayer(osm, 'lift')].flatMap(linesOf), s.area.marginM),
      onPiste: pisteMask(t, ofLayer(osm, 'piste').flatMap(linesOf), s.heat.pisteM),
      loopZones,
    },
    { keepPlacesM: s.area.keepPlacesM, heat: s.heat },
  );
  const features: ToursFeature[] = [...loopLayers, ...kept];
  return {
    type: 'FeatureCollection',
    meta: {
      spot: input.spot.id,
      built: input.built,
      osmDate: input.osmDate,
      method: s.method,
      settingsHash: settingsHash(s),
      box: { w: input.box.w, s: input.box.s, e: input.box.e, n: input.box.n },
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
