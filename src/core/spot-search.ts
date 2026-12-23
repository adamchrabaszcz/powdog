// The place search behind "Suggest a spot" (#274, ADR 0023): Open-Meteo's free geocoding asked for a name, its
// answer shaped for the page, each place with its height, a map link and the catalogue spots near it ("already
// here?"). No I/O: the Worker fetches, this builds the address and reads the answer.

import type { Country, Spot } from './spots.ts';
import { distanceKm } from './stations.ts';

export const GEOCODING_SEARCH = 'https://geocoding-api.open-meteo.com/v1/search';

/** How far from a place a catalogue spot counts as "already here?", and how many places to ask for. Tuned here. */
export interface SpotSearchSettings {
  nearKm: number;
  count: number;
}

export const DEFAULT_SPOT_SEARCH: SpotSearchSettings = { nearKm: 10, count: 10 };

/** The search's address: the name, in English names, as JSON. The country is filtered from the answer. */
export const geocodingUrl = (name: string, s: SpotSearchSettings = DEFAULT_SPOT_SEARCH) =>
  `${GEOCODING_SEARCH}?name=${encodeURIComponent(name)}&count=${s.count}&language=en&format=json`;

/** OpenStreetMap at a point, marked: the link the bot's comments use too (ADR 0021). */
export const osmLink = (lat: number, lon: number) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=14/${lat}/${lon}`;

/** A catalogue spot near a place: its id for its page, its name, how far in km to one decimal. */
export interface NearSpot {
  id: string;
  name: string;
  km: number;
}

/** A place the search found, as the page lists it. */
export interface PlaceMatch {
  name: string;
  /** Its region (Open-Meteo's `admin1`), null when it has none. */
  admin: string | null;
  lat: number;
  lon: number;
  /** Metres above sea level, null when the search gives none. */
  elevationM: number | null;
  osm: string;
  /** Catalogue spots within `nearKm`, nearest first. */
  near: NearSpot[];
}

/** The answer: the places in the country (none is an empty list), or failed when the search's answer can't be read. */
export type SpotSearch = { state: 'ok'; matches: PlaceMatch[] } | { state: 'failed' };

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const text = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : null);

/** The catalogue spots within `nearKm` of a point, nearest first. */
export function nearSpots(point: { lat: number; lon: number }, spots: readonly Pick<Spot, 'id' | 'name' | 'lat' | 'lon'>[], s: SpotSearchSettings = DEFAULT_SPOT_SEARCH): NearSpot[] {
  return spots
    .map((spot) => ({ id: spot.id, name: spot.name, km: distanceKm(point, spot) }))
    .filter((n) => n.km <= s.nearKm)
    .sort((a, b) => a.km - b.km)
    .map((n) => ({ ...n, km: Math.round(n.km * 10) / 10 }));
}

/**
 * Open-Meteo's answer read for one country: each result in it with a name and a point, in the search's order.
 * No `results` (nothing found) is an empty list; anything but an object, or `results` not a list, is failed.
 */
export function shapeSearch(json: unknown, country: Country, spots: readonly Pick<Spot, 'id' | 'name' | 'lat' | 'lon'>[], s: SpotSearchSettings = DEFAULT_SPOT_SEARCH): SpotSearch {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { state: 'failed' };
  const { results } = json as { results?: unknown };
  if (results === undefined) return { state: 'ok', matches: [] };
  if (!Array.isArray(results)) return { state: 'failed' };
  const matches = results.flatMap((r: unknown): PlaceMatch[] => {
    if (!r || typeof r !== 'object') return [];
    const { name, latitude: lat, longitude: lon, elevation, admin1, country_code: code } = r as Record<string, unknown>;
    const placeName = text(name);
    if (code !== country || !placeName || !num(lat) || !num(lon)) return [];
    return [{ name: placeName, admin: text(admin1), lat, lon, elevationM: num(elevation) ? Math.round(elevation) : null, osm: osmLink(lat, lon), near: nearSpots({ lat, lon }, spots, s) }];
  });
  return { state: 'ok', matches };
}
