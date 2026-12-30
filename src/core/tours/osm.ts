// What the tours model reads from OpenStreetMap's elements (#337, ADR 0024): each element's lines and rings, and
// what it is by its tags (forest, a trail, a road, a lift, a car park, a hut, a park zone). One place for the
// tags, shared by the model's masks and the file's OSM layers. No I/O.

import { joinRings } from '../spot-verify/overpass.ts';
import type { LatLon, LonLat, OsmElement } from './types.ts';

export const tagsOf = (el: OsmElement): Record<string, string> => el.tags ?? {};

export const lineOf = (geometry: LatLon[] | undefined): LonLat[] => (geometry ?? []).map((p) => [p.lon, p.lat]);

/** A relation's member ways as lines. */
export const memberLines = (el: OsmElement): LonLat[][] =>
  (el.members ?? []).filter((m) => m.type === 'way' && m.geometry?.length).map((m) => lineOf(m.geometry));

/**
 * An area's rings: a closed way, or a relation's member ways joined end to end, outer and inner apart. A ring that
 * doesn't close (a member missing) is left out: it would break the even-odd fill into stripes.
 */
export function ringsOf(el: OsmElement): { outer: LonLat[][]; inner: LonLat[][] } {
  if (el.type === 'way') {
    const line = lineOf(el.geometry);
    const closed = line.length >= 4 && line[0]![0] === line.at(-1)![0] && line[0]![1] === line.at(-1)![1];
    return { outer: closed ? [line] : [], inner: [] };
  }
  const members = (el.members ?? []).filter((m) => m.type === 'way' && m.geometry?.length);
  const byRole = (inner: boolean) => joinRings(members.filter((m) => (m.role === 'inner') === inner).map((m) => lineOf(m.geometry)));
  return { outer: byRole(false), inner: byRole(true) };
}

/** A point for a node, or a way's centre (`out center`) or first point. */
export function pointOf(el: OsmElement): LatLon | null {
  if (typeof el.lat === 'number' && typeof el.lon === 'number') return { lat: el.lat, lon: el.lon };
  if (el.center) return el.center;
  return el.geometry?.[0] ?? null;
}

/** A piste of this kind; a ski area's boundary (`landuse=winter_sports`) carries `piste:type` too, but is no piste (#396). */
export const hasPiste = (t: Record<string, string>, kind: string) => t.landuse !== 'winter_sports' && (t['piste:type'] ?? '').split(';').includes(kind);

export const isForest = (t: Record<string, string>) => t.landuse === 'forest' || t.natural === 'wood';
export const isScrub = (t: Record<string, string>) => t.natural === 'scrub';
export const isTown = (t: Record<string, string>) => t.landuse === 'residential';
export const isCliff = (t: Record<string, string>) => t.natural === 'cliff';
export const isSkitour = (t: Record<string, string>) => hasPiste(t, 'skitour');
export const isPiste = (t: Record<string, string>) => hasPiste(t, 'downhill');
/** Paths and tracks; footways and bridleways count for the model's trails too. */
export const isPathOrTrack = (t: Record<string, string>) => /^(path|track)$/.test(t.highway ?? '');
export const isTrailWay = (t: Record<string, string>) => /^(path|track|footway|bridleway)$/.test(t.highway ?? '');
export const isHikingRoute = (el: OsmElement) => el.type === 'relation' && tagsOf(el).route === 'hiking';
/** Roads a run can end at: a way out to the car. */
export const isRoad = (t: Record<string, string>) => /^(primary|secondary|tertiary|unclassified|residential|service|living_street)$/.test(t.highway ?? '');
/** An old piste: a cleared line through the forest, ridden like a piste. */
export const isOldPiste = (t: Record<string, string>) =>
  Object.keys(t).some((k) => /^(disused|abandoned|was):piste:type$/.test(k)) || t['piste:abandoned'] === 'yes' || /disused|abandoned|closed/.test(t['piste:status'] ?? '');
/**
 * `aerialway` values that are no lift people ride (#354): a station; a goods lift, zip line or carpet; a lift that
 * doesn't run (disused, abandoned, being built or only proposed); and `yes`, a lift of no known kind a loop
 * shouldn't rely on.
 */
const NOT_RIDDEN_AERIALWAYS = new Set(['station', 'goods', 'zip_line', 'magic_carpet', 'disused', 'abandoned', 'construction', 'proposed', 'yes']);
/** Lifecycle tags that mark a lift as not running. */
const NOT_RUNNING_TAGS = ['disused', 'abandoned', 'construction'] as const;
/**
 * A lift people ride: the one rule for the lift layer, the lift bases, the run starts and the ski area (#354). A way
 * mapped only with a lifecycle prefix (`disused:aerialway=…`) carries no `aerialway` and is no lift either.
 */
export const isRiddenLift = (t: Record<string, string>) => !!t.aerialway && !NOT_RIDDEN_AERIALWAYS.has(t.aerialway) && !NOT_RUNNING_TAGS.some((k) => t[k] === 'yes');
export const isPeak = (el: OsmElement) => el.type === 'node' && tagsOf(el).natural === 'peak';
export const isParking = (t: Record<string, string>) => t.amenity === 'parking';
export const isHut = (t: Record<string, string>) => /^(alpine_hut|wilderness_hut|chalet)$/.test(t.tourism ?? '');
/** A stream or river: twin loops are told apart by the one they go down (#426). */
export const isStream = (t: Record<string, string>) => /^(stream|river)$/.test(t.waterway ?? '');
/** A settlement a loop's bottom is named after (#426): a village, hamlet, locality or lone dwelling. */
export const isSettlement = (t: Record<string, string>) => /^(village|hamlet|locality|isolated_dwelling)$/.test(t.place ?? '');
/** A shelter or a named place on the ridge (Česká budka): where people stop and drop in. */
export const isShelter = (t: Record<string, string>) =>
  (t.amenity === 'shelter' && !/picnic|pavilion|public_transport|gazebo/.test(t.shelter_type ?? '')) || (t.place === 'locality' && /budka|bouda/i.test(t.name ?? ''));
/** Which protected areas are park zones, by their `protect_class` (config/tours.json `zones`). */
export interface ZoneClasses {
  /** Nature reserves with one of these classes are park zones… */
  reserveClasses: string[];
  /** …and those without a class. */
  reserveWithoutClass: boolean;
  /** Protected areas with one of these classes (strict reserves) are park zones. */
  protectedAreaClasses: string[];
}

/** Krkonoše's quiet zone, by its name or its `protection_title`. */
const QUIET_ZONE_TITLE = 'Klidová zóna národního parku';

/**
 * A park zone's rule away from marked routes, or null for an area that isn't one (the prototype's reading of the
 * rules, to check per park): Krkonoše's quiet zone, national parks, nature reserves and strict protected areas.
 * Landscape parks (class 5), Natura 2000 sites and the other classes aren't: OSM also tags them as protected, but
 * skiing is fine there. A park zone is drawn hatched, with its dog rule on the loops crossing it.
 */
export function parkZoneRule(t: Record<string, string>, s: ZoneClasses): string | null {
  if (/Klidová/.test(t.name ?? '') || t.protection_title === QUIET_ZONE_TITLE) return 'KRNAP quiet zone: marked routes only';
  if (t.boundary === 'national_park') return 'national park: marked trails only';
  const cls = t.protect_class;
  if (t.leisure === 'nature_reserve' && (cls === undefined ? s.reserveWithoutClass : s.reserveClasses.includes(cls))) return 'nature reserve: marked trails only';
  if (t.boundary === 'protected_area' && cls !== undefined && s.protectedAreaClasses.includes(cls)) return 'strict reserve: marked trails only';
  return null;
}

/** Marked trails' colours, in the order the trail mask stores them (index + 1), and how they're drawn. */
export const TRAIL_COLOURS = ['red', 'blue', 'green', 'yellow', 'black'] as const;
export type TrailColour = (typeof TRAIL_COLOURS)[number];
export const TRAIL_COLOUR_HEX: Record<TrailColour, string> = { red: '#d62828', blue: '#1d4ed8', green: '#15803d', yellow: '#eab308', black: '#111111' };
/** A hiking route's colour from its `osmc:symbol`, or null. */
export function trailColour(t: Record<string, string>): (typeof TRAIL_COLOURS)[number] | null {
  const c = (t['osmc:symbol'] ?? '').split(':')[0] ?? '';
  return (TRAIL_COLOURS as readonly string[]).includes(c) ? (c as (typeof TRAIL_COLOURS)[number]) : null;
}

export const osmRef = (el: OsmElement) => `${el.type}/${el.id}`;
