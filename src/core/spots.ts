// The shared spot catalogue (config/spots.json). The JSON Schema checks each entry's shape;
// these checks cover what a schema can't: relations between fields and across spots.
//
// One source of truth (ADR 0011): the allowed values and field names below are the lists the
// types are built from, and spots.test.ts checks they match the JSON Schema exactly.

// The one distance on the earth the stations' siting check uses too (stations.ts imports only types from here).
import { distanceKm } from './stations.ts';
// The tours map's area, which a spot's tour tops must lie in (#372).
import { areaBox } from './tours/grid.ts';
import { DEFAULT_TOURS } from './tours/settings.ts';

export const COUNTRIES = ['PL', 'CZ', 'SK', 'AT', 'CH', 'IT', 'FR', 'DE'] as const;
export const DOG_RULES = ['allowed', 'leash', 'banned', 'unknown'] as const;
/** What's under the snow on the terrain the owner tours there (#41); each kind has its own minimum depth. */
export const GROUNDS = ['grassy', 'mixed', 'rocky', 'glacier'] as const;
/** Which way the slopes you ride face (#68); flat is open, gentle terrain. */
export const EXPOSURES = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW', 'flat'] as const;
export type Country = (typeof COUNTRIES)[number];
export type Exposure = (typeof EXPOSURES)[number];
export type DogRule = (typeof DOG_RULES)[number];
export type Ground = (typeof GROUNDS)[number];

export interface AvalancheRegion {
  /** The EAWS feed file, e.g. "CZ", "PL-12", "AT-04". */
  feed: string;
  /** The micro-region inside that feed, e.g. "CZ-04", "AT-04-01". */
  region: string;
}

/** A named top a spot's summit tours may start from (#372), from OpenStreetMap. */
export interface TourTop {
  name: string;
  lat: number;
  lon: number;
}

export interface Spot {
  id: string;
  name: string;
  country: Country;
  range: string;
  lat: number;
  lon: number;
  topElevationM: number;
  baseElevationM: number;
  lifts: boolean;
  /** The resort's groomed pistes, km, as it publishes them (#106); only where there are lifts. */
  pisteKm?: number;
  /** The resort's lifts and cable cars, as it publishes them (#106). */
  liftCount?: number;
  /** The resort's LiftRadar file, "<country>/<id>" (#252, ADR 0018), for which lifts and routes are open; lift spots only. */
  liftradar?: string;
  /**
   * The lifts that reach the top or the high terrain, by their LiftRadar names exactly (#252). Overrides the
   * heights; absent: the lifts whose top is within `openStatus.topLiftWithinM` of the highest lift's.
   */
  topLifts?: string[];
  /** null where no avalanche bulletin exists for the area (ADR 0004). */
  avalanche: AvalancheRegion | null;
  dogs: DogRule;
  /** What's under the snow where you'd tour and ride: grassy runs or meadows, mixed, rocky, glacier. */
  ground: Ground;
  /** The sides you ride there, by which way they face: each gets its own snowpack, and a day is scored on its best side. */
  exposure: Exposure[];
  webcams: string[];
  /**
   * Where the bottom's temperature is asked (#236): a weather station at the bottom's height in its valley,
   * asked at `baseElevationM`. Absent: the top's temperature moved down at `base.lapseRateCPer100m`.
   */
  basePoint?: { lat: number; lon: number };
  /**
   * Other tops the tours map's summit tours start from (#372), beyond the spot's own start: a split loop whose descent
   * starts within `area.seedLiftM` of one belongs to the spot. Each lies inside the spot's tours area.
   */
  tourTops?: TourTop[];
  /** Fields still to be checked against a primary source. */
  verify?: string[];
}

/** How far a spot's `basePoint` may lie from the spot, km: the valley below it, not the next range (#236). */
export const BASE_POINT_MAX_KM = 20;

export interface Catalogue {
  spots: Spot[];
}

/** Every field of a spot, checked against the schema's properties in the tests. */
export const SPOT_FIELDS = [
  'id', 'name', 'country', 'range', 'lat', 'lon', 'topElevationM', 'baseElevationM',
  'lifts', 'pisteKm', 'liftCount', 'liftradar', 'topLifts', 'avalanche', 'dogs', 'ground', 'exposure', 'webcams', 'basePoint', 'tourTops', 'verify',
] as const satisfies readonly (keyof Spot)[];

// Compile-time check the other way round: a field added to `Spot` but not to the list fails here.
type MissingFromList = Exclude<keyof Spot, (typeof SPOT_FIELDS)[number]>;
const _everyFieldListed: [MissingFromList] extends [never] ? true : MissingFromList = true;
void _everyFieldListed;

/**
 * Whether the region is in its feed by whole parts (#287): the feed itself (`IT-25-SO-LI`), or the feed then `-`
 * (`CH-4213` in `CH`), so feed `AT-0` never takes region `AT-07`.
 */
export const regionInFeed = ({ feed, region }: AvalancheRegion) => region === feed || region.startsWith(`${feed}-`);

/** Problems the schema can't see. Returns an empty list when the catalogue is consistent. */
export function catalogueProblems(catalogue: Catalogue): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const spot of catalogue.spots) {
    if (seen.has(spot.id)) problems.push(`${spot.id}: duplicate id`);
    seen.add(spot.id);
    if (spot.baseElevationM >= spot.topElevationM) {
      problems.push(`${spot.id}: base elevation ${spot.baseElevationM} m is not below top ${spot.topElevationM} m`);
    }
    if (spot.avalanche && !regionInFeed(spot.avalanche)) {
      problems.push(`${spot.id}: avalanche region ${spot.avalanche.region} is not in feed ${spot.avalanche.feed}`);
    }
    if (spot.exposure.includes('flat') && spot.exposure.length > 1) {
      problems.push(`${spot.id}: exposure "flat" can't be combined with sides`);
    }
    // What's open comes from a resort's lifts (#252): a spot without lifts has no resort to read.
    if (spot.liftradar && !spot.lifts) problems.push(`${spot.id}: a LiftRadar resort but no lifts`);
    if (spot.topLifts && !spot.liftradar) problems.push(`${spot.id}: top lifts without a LiftRadar resort`);
    if (spot.basePoint) {
      const km = distanceKm(spot, spot.basePoint);
      if (km > BASE_POINT_MAX_KM) problems.push(`${spot.id}: base point is ${km.toFixed(1)} km away`);
    }
    if (spot.tourTops) {
      const box = areaBox(spot.lat, spot.lon, DEFAULT_TOURS.areaKm);
      for (const top of spot.tourTops) {
        const inBox = top.lat >= box.s && top.lat <= box.n && top.lon >= box.w && top.lon <= box.e;
        if (!inBox) problems.push(`${spot.id}: tour top ${top.name} is outside its tours area`);
      }
    }
    for (const field of spot.verify ?? []) {
      // Own fields only: `in` would also accept inherited names like "toString".
      if (!Object.hasOwn(spot, field)) problems.push(`${spot.id}: verify lists unknown field "${field}"`);
    }
  }
  return problems;
}
