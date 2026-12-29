// Where the owner checks each field of a new spot (#301, ADR 0022): links a person can open, at the spot's own
// coordinates, for the source table's "check" column. Built from the entry alone (and the query the run posted),
// so nothing is fetched for them. No I/O.

import { liftradarMapUrl, liftradarPageUrl } from '../lift-status.ts';
import type { Spot } from '../spots.ts';
import { elevationUrls } from './elevation.ts';
import type { VerifiedField } from './finding.ts';
import type { Point } from './geo.ts';

export interface CheckLink {
  label: string;
  url: string;
}

/** What the run knows beyond the entry: the Overpass query it posted, so overpass-turbo shows the same answer. */
export interface CheckContext {
  overpassQuery?: string;
}

const ZOOM = 15;
const round = (x: number) => Math.round(x * 1e5) / 1e5;

/** OpenStreetMap's map with a marker at the point. */
export const osmMapUrl = (p: Point, zoom = ZOOM) => `https://www.openstreetmap.org/?mlat=${round(p.lat)}&mlon=${round(p.lon)}#map=${zoom}/${round(p.lat)}/${round(p.lon)}`;
/** Mapy.com's tourist map (contours, hill shading) with a marker at the point. */
export const topoMapUrl = (p: Point) => `https://mapy.com/en/turisticka?source=coor&id=${round(p.lon)}%2C${round(p.lat)}&x=${round(p.lon)}&y=${round(p.lat)}&z=${ZOOM}`;
/** Open-Meteo's height at the point: one line of JSON. */
export const heightUrl = (p: Point) => elevationUrls([p])[0]!;
/** The query on overpass-turbo's map, run as it opens; brackets encoded too, so a markdown link holds it. */
export const overpassTurboUrl = (query: string) => `https://overpass-turbo.eu/?Q=${encodeURIComponent(query).replace(/\(/g, '%28').replace(/\)/g, '%29')}&R`;
/** EAWS's map of every region's bulletin: a region has no link of its own. */
export const EAWS_MAP_URL = 'https://www.avalanches.org/';

export const osmMap = (p: Point): CheckLink => ({ label: 'OSM map', url: osmMapUrl(p) });
export const topoMap = (p: Point): CheckLink => ({ label: 'topo map', url: topoMapUrl(p) });
export const height = (p: Point, label = 'Open-Meteo height'): CheckLink => ({ label, url: heightUrl(p) });

/** The links to check one field at the spot's top, whether code sourced it or not. */
export function checkLinks(field: VerifiedField, entry: Spot, ctx: CheckContext = {}): CheckLink[] {
  const p = { lat: entry.lat, lon: entry.lon };
  // the resort's page and map, for people; the source column links its JSON (#407)
  const liftradar =
    entry.lifts && entry.liftradar
      ? [
          { label: 'LiftRadar', url: liftradarPageUrl(entry.liftradar) },
          { label: 'LiftRadar map', url: liftradarMapUrl(entry.liftradar) },
        ]
      : [];
  switch (field) {
    case 'avalanche':
      return [{ label: 'EAWS map', url: EAWS_MAP_URL }, osmMap(p)];
    case 'baseElevationM':
      return liftradar.length ? liftradar : [osmMap(p), topoMap(p)];
    case 'pisteKm':
    case 'liftCount':
      return liftradar.length ? liftradar : [osmMap(p)];
    case 'topElevationM':
    case 'exposure':
      return [topoMap(p), height(p)];
    case 'ground':
      return [osmMap(p), ...(ctx.overpassQuery ? [{ label: 'overpass-turbo', url: overpassTurboUrl(ctx.overpassQuery) }] : [])];
    case 'dogs':
      return [osmMap(p)];
  }
}
