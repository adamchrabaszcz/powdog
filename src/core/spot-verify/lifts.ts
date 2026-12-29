// A lift spot's size from LiftRadar (#273, ADR 0022, ADR 0018): its bottom's height and its lifts from the
// resort's details, its pistes' km from the resort's own file, else from the map. No I/O.

import { LIFTRADAR_CREDIT, creditHost, creditsOf, liftradarDetailsUrl, liftradarResortUrl } from '../lift-status.ts';
import { type Fetched, type Finding, sourced, unsourced } from './finding.ts';
import type { TopReach } from './top.ts';

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const oneDecimal = (km: number) => Math.round(km * 10) / 10;

/**
 * The pistes' km in this order: the resort file's `slopes.total_km`; the sum of its `slopes_by_difficulty`
 * total_km, when every difficulty has one; the details' routes' `map_length_m` summed (those that have one).
 * To 0.1 km; null when none gives it.
 */
export function pisteKmFrom(resort: unknown, details: unknown): { km: number; from: 'resort' | 'difficulty' | 'map' } | null {
  if (isObject(resort)) {
    if (isObject(resort.slopes) && positive(resort.slopes.total_km)) return { km: oneDecimal(resort.slopes.total_km), from: 'resort' };
    const byDifficulty = isObject(resort.slopes_by_difficulty) ? Object.values(resort.slopes_by_difficulty) : [];
    const kms = byDifficulty.map((d) => (isObject(d) ? d.total_km : null));
    if (kms.length && kms.every(positive)) return { km: oneDecimal(kms.reduce((a, b) => a + b, 0)), from: 'difficulty' };
  }
  const lengths = (isObject(details) && Array.isArray(details.slopes) ? details.slopes : []).flatMap((r) => (isObject(r) && positive(r.map_length_m) ? [r.map_length_m] : []));
  return lengths.length ? { km: oneDecimal(lengths.reduce((a, b) => a + b, 0) / 1000), from: 'map' } : null;
}

/** "LiftRadar (liftradar.eu), from skiarenaszrenica.pl, openstreetmap.org": the credits its licence asks for. */
function creditWords(resort: unknown): { words: string; osm: boolean } {
  const credits = creditsOf(isObject(resort) ? resort.source_details : undefined);
  const osm = credits.some((url) => creditHost(url).endsWith('openstreetmap.org'));
  return { words: [LIFTRADAR_CREDIT, ...credits.map(creditHost)].join(', '), osm };
}

/** The highest lift top in LiftRadar's details, m: each lift's `top_m`, else its `map_top_m`; null when none gives one. */
export function highestLiftTopM(details: Fetched): number | null {
  const lifts = details.kind === 'json' && isObject(details.json) && Array.isArray(details.json.lifts) ? details.json.lifts : [];
  const tops = lifts.flatMap((l) => {
    const top = isObject(l) ? (positive(l.top_m) ? l.top_m : l.map_top_m) : null;
    return positive(top) ? [top] : [];
  });
  return tops.length ? Math.max(...tops) : null;
}

/** Why a LiftRadar file isn't there to read ("LiftRadar's details file could not be read (timed out)"); null when it is. */
export const failedFile = (f: Fetched, what: string): string | null => (f.kind === 'json' ? null : `LiftRadar's ${what} file ${f.kind === 'missing' ? 'is not there' : `could not be read (${f.reason})`}`);

/** What a lift spot's top is compared with: `highestLiftTopM`, else why there's none (the details' failure, if it failed). */
export function liftReach(details: Fetched): TopReach {
  const m = highestLiftTopM(details);
  const why = failedFile(details, 'details');
  return { what: 'lifts', m, ...(m === null && why && { why }) };
}

/**
 * baseElevationM (the details' `bottom.elevation_m`, below `topM`), liftCount (its lifts) and pisteKm
 * (`pisteKmFrom`) for a resort ("<country>/<id>"); each field a reason when its file failed or lacks it.
 */
export function liftFindings(ref: string, resort: Fetched, details: Fetched, topM: number): Finding[] {
  const failed = failedFile;
  const detailsJson = details.kind === 'json' ? details.json : null;
  const resortJson = resort.kind === 'json' ? resort.json : null;
  const { words, osm } = creditWords(resortJson);
  const detailsUrl = liftradarDetailsUrl(ref);

  const bottom = isObject(detailsJson) && isObject(detailsJson.bottom) ? detailsJson.bottom.elevation_m : null;
  const base = failed(details, 'details')
    ? unsourced('baseElevationM', failed(details, 'details')!)
    : !positive(bottom)
      ? unsourced('baseElevationM', "LiftRadar's details give no bottom height")
      : Math.round(bottom) >= topM
        ? unsourced('baseElevationM', `LiftRadar's bottom (${Math.round(bottom)} m) isn't below the top`)
        : sourced('baseElevationM', Math.round(bottom), detailsUrl, `the resort's bottom; ${words}`, osm);

  const lifts = isObject(detailsJson) && Array.isArray(detailsJson.lifts) ? detailsJson.lifts.length : 0;
  const liftCount = failed(details, 'details')
    ? unsourced('liftCount', failed(details, 'details')!)
    : lifts > 0
      ? sourced('liftCount', lifts, detailsUrl, `the lifts LiftRadar lists; ${words}`, osm)
      : unsourced('liftCount', "LiftRadar's details list no lifts");

  const km = pisteKmFrom(resortJson, detailsJson);
  const pisteKm = km
    ? sourced(
        'pisteKm',
        km.km,
        km.from === 'map' ? detailsUrl : liftradarResortUrl(ref),
        `${km.from === 'resort' ? "the resort's total" : km.from === 'difficulty' ? 'the sum of its difficulties' : "the routes' lengths, from the map"}; ${words}`,
        osm,
      )
    : unsourced('pisteKm', failed(resort, 'resort') ?? 'LiftRadar gives no piste km');

  return [base, liftCount, pisteKm];
}
