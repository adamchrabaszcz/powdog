// A spot someone asks to add (#272, ADR 0021), checked against the catalogue: the same checks the
// catalogue keeps, and whether it's already there by name or by distance. No I/O; the schema check is
// the command line's (src/cli/spot-check.ts), so ajv stays out of the core.

import { distanceKm } from './stations.ts';
import { type AvalancheRegion, type Catalogue, type Spot, catalogueProblems } from './spots.ts';

export interface SpotCheckSettings {
  /** Catalogue spots within this distance are listed as nearby, km. */
  listWithinKm: number;
  /** A catalogue spot this close is taken for the same spot, km. */
  duplicateWithinKm: number;
}

export const DEFAULT_SPOT_CHECK: SpotCheckSettings = { listWithinKm: 10, duplicateWithinKm: 2 };

export interface SpotCheck {
  /** The catalogue's own checks that concern the new entry (a clashing id, base not below top…). */
  problems: string[];
  /**
   * What the owner should look at but doesn't fail the check: an avalanche region other than the one the
   * point lies in. A warning, not a problem: on 23 Dec 2026 three catalogue spots differ for good reasons
   * (Śnieżnik's top on the border inside CZ-06, the Tatras' PL-12 split into PL-12-01 and -02 on 19 Nov).
   */
  warnings: string[];
  /** Catalogue spots with the same name, case and diacritics aside. */
  sameName: { id: string; name: string }[];
  /** Catalogue spots within `listWithinKm`, nearest first, km to 0.1. */
  near: { id: string; name: string; km: number }[];
  /** Same name, or a spot within `duplicateWithinKm`. */
  duplicate: boolean;
}

/** A name for comparing: lowercase, no diacritics (ł has none to strip, so it's mapped), single spaces. */
export function foldName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const regionWords = (r: AvalancheRegion | null) => (r ? `${r.feed} / ${r.region}` : 'null');

/** A warning when the entry's avalanche region isn't the one found at its point; null when they agree. */
export function regionWarning(entry: Spot, found: AvalancheRegion | null): string | null {
  const given = entry.avalanche;
  if (given?.feed === found?.feed && given?.region === found?.region) return null;
  const where = found ? `the point is in ${regionWords(found)}` : 'no bulletin covers the point';
  return `${entry.id}: avalanche is ${regionWords(given)} but ${where}`;
}

/**
 * `foundRegion`: the EAWS micro-region at the entry's point (`regionAt`), null where none is; leave it out
 * when the region files weren't read, and the region isn't checked.
 */
export function checkNewSpot(
  catalogue: Catalogue,
  entry: Spot,
  settings: SpotCheckSettings = DEFAULT_SPOT_CHECK,
  foundRegion?: AvalancheRegion | null,
): SpotCheck {
  // The whole catalogue with the entry, so a clashing id shows; only the lines naming the entry are its own.
  const problems = catalogueProblems({ spots: [...catalogue.spots, entry] }).filter((p) => p.startsWith(`${entry.id}: `));
  const warning = foundRegion === undefined ? null : regionWarning(entry, foundRegion);
  const name = foldName(entry.name);
  const sameName = catalogue.spots.filter((s) => foldName(s.name) === name).map(({ id, name }) => ({ id, name }));
  const near = catalogue.spots
    .map((s) => ({ id: s.id, name: s.name, km: Math.round(distanceKm(entry, s) * 10) / 10 }))
    .filter((s) => s.km <= settings.listWithinKm)
    .sort((a, b) => a.km - b.km);
  const duplicate = sameName.length > 0 || near.some((s) => s.km <= settings.duplicateWithinKm);
  return { problems, warnings: warning ? [warning] : [], sameName, near, duplicate };
}
