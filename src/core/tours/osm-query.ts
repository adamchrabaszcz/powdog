// The one Overpass query the tours model reads (#337, ADR 0024): every OpenStreetMap input of the model and the map
// layers, over the spot's area, with geometry. Part of the model, so a change to it rebuilds every spot's file
// (`TOURS_INPUTS` in src/cli/tours-plan.ts). No I/O: src/cli/tours-fetch.ts sends it.

import type { Box } from './types.ts';

/** How long Overpass may take on it, seconds. */
export const OVERPASS_QUERY_S = 180;

export function toursQuery(box: Box): string {
  const b = `(${box.s},${box.w},${box.n},${box.e})`;
  return [
    `[out:json][timeout:${OVERPASS_QUERY_S}];`,
    '(',
    // lifts, stations, pistes (and the old ones, a cleared line through the forest), routes
    `  way["aerialway"]${b};`,
    `  node["aerialway"="station"]${b};`,
    `  way["piste:type"]${b};`,
    `  relation["piste:type"]${b};`,
    `  way["disused:piste:type"]${b};`,
    `  way["abandoned:piste:type"]${b};`,
    `  way["piste:abandoned"="yes"]${b};`,
    `  way["piste:status"~"^(disused|abandoned|closed)$"]${b};`,
    `  way["was:piste:type"]${b};`,
    `  relation["route"~"^(hiking|ski)$"]${b};`,
    // paths, tracks and roads (a run's way out)
    `  way["highway"~"^(path|track|footway|bridleway|primary|secondary|tertiary|unclassified|residential|service|living_street)$"]${b};`,
    // what's on the ground
    `  way["natural"~"^(wood|scrub|heath|grassland|scree|bare_rock|cliff)$"]${b};`,
    `  relation["natural"~"^(wood|scrub|heath|grassland|scree|bare_rock)$"]${b};`,
    `  way["landuse"~"^(forest|residential|meadow)$"]${b};`,
    `  relation["landuse"="forest"]${b};`,
    `  way["waterway"~"^(stream|river)$"]["name"]${b};`,
    // where people start and stop
    `  node["natural"="peak"]${b};`,
    `  node["amenity"="parking"]${b};`,
    `  way["amenity"="parking"]${b};`,
    `  node["amenity"="shelter"]${b};`,
    `  way["amenity"="shelter"]${b};`,
    // named settlements, a loop's bottom (#426); the ridge's named places (Česká budka) among them
    `  node["place"~"^(village|hamlet|locality|isolated_dwelling)$"]["name"]${b};`,
    `  node["tourism"~"^(alpine_hut|wilderness_hut|chalet)$"]${b};`,
    `  way["tourism"~"^(alpine_hut|wilderness_hut)$"]${b};`,
    // parks and reserves
    `  relation["boundary"~"^(protected_area|national_park)$"]${b};`,
    `  way["boundary"~"^(protected_area|national_park)$"]${b};`,
    `  relation["leisure"="nature_reserve"]${b};`,
    `  way["leisure"="nature_reserve"]${b};`,
    ');',
    'out geom;',
  ].join('\n');
}
