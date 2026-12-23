// A new spot's dog rule (#273, ADR 0022): the national parks and protected areas at its point, looked up in the
// owner-written config/dog-rules.json; the strictest rule wins where several apply. No rule known is
// `unknown`, which counts as sourced (the owner's decision). No I/O.

import type { Catalogue, DogRule } from '../spots.ts';
import { type Finding, sourced } from './finding.ts';
import { type OsmArea, osmUrl } from './overpass.ts';

/** The rules an area can have; `unknown` is never a rule, it's what no rule gives. */
export const AREA_DOG_RULES = ['banned', 'leash', 'allowed'] as const satisfies readonly DogRule[];
export type AreaDogRule = (typeof AREA_DOG_RULES)[number];

/** One area's rule: its OSM object ("relation/123"), its name, the rule and where it's from. */
export interface DogAreaRule {
  osm: string;
  name: string;
  dogs: AreaDogRule;
  source: string;
}

export interface DogRules {
  rules: DogAreaRule[];
}

/** The strictest of several: banned over leash over allowed. */
export const strictest = (rules: AreaDogRule[]): AreaDogRule | null => AREA_DOG_RULES.find((r) => rules.includes(r)) ?? null;

export function verifyDogs(areas: OsmArea[], rules: DogRules): Finding {
  const known = rules.rules.filter((r) => areas.some((a) => a.ref === r.osm));
  const rule = strictest(known.map((r) => r.dogs));
  if (!rule) {
    const names = areas.map((a) => `${a.name} (${a.ref})`).join(', ');
    return sourced('dogs', 'unknown', 'no dog rule known for this place', names ? `in ${names}: none in config/dog-rules.json` : 'in no national park or protected area on OpenStreetMap', true);
  }
  const by = known.filter((r) => r.dogs === rule);
  return sourced('dogs', rule, osmUrl(by[0]!.osm), `${by.map((r) => `${r.name}: ${r.source}`).join('; ')} (config/dog-rules.json)`, true);
}

/** Each catalogue spot's areas, as the calibration read them. */
export interface SpotAreas {
  id: string;
  areas: OsmArea[];
}

/**
 * The rules the catalogue supports (#273): an area gets one only where every catalogue spot inside it with a
 * known rule has the same; an area whose spots disagree is `disputed` and gets none.
 */
export function seedDogRules(catalogue: Catalogue, spotAreas: SpotAreas[]): { rules: DogAreaRule[]; disputed: { osm: string; name: string; spots: string[] }[] } {
  const byArea = new Map<string, { name: string; spots: { id: string; dogs: AreaDogRule }[] }>();
  for (const { id, areas } of spotAreas) {
    const dogs = catalogue.spots.find((s) => s.id === id)?.dogs;
    if (!dogs || dogs === 'unknown') continue;
    for (const a of areas) {
      const entry = byArea.get(a.ref) ?? { name: a.name, spots: [] };
      entry.spots.push({ id, dogs });
      byArea.set(a.ref, entry);
    }
  }
  const rules: DogAreaRule[] = [];
  const disputed: { osm: string; name: string; spots: string[] }[] = [];
  for (const [osm, { name, spots }] of [...byArea.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const values = new Set(spots.map((s) => s.dogs));
    const ids = spots.map((s) => s.id);
    if (values.size === 1) rules.push({ osm, name, dogs: spots[0]!.dogs, source: `the catalogue's owner-checked value (config/spots.json ${ids.join(', ')})` });
    else disputed.push({ osm, name, spots: spots.map((s) => `${s.id} ${s.dogs}`) });
  }
  return { rules, disputed };
}
