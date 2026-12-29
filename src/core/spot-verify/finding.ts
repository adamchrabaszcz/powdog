// One verifier's answer for one field (#273, ADR 0022): a value with its source, or the reason it couldn't
// source one, so the field stays as the model made it and in `verify`. No I/O.

import type { Spot } from '../spots.ts';
import type { CheckLink } from './check-links.ts';

/** The fields code sources; the rest (name, range, lifts, webcams) stay as the model made them. */
export const VERIFIED_FIELDS = ['topElevationM', 'avalanche', 'baseElevationM', 'pisteKm', 'liftCount', 'exposure', 'ground', 'dogs'] as const;
export type VerifiedField = (typeof VERIFIED_FIELDS)[number];

export type Finding =
  | {
      field: VerifiedField;
      sourced: true;
      value: Spot[VerifiedField];
      /** A URL, or the source's name when it has none ("no EAWS region at the point"). */
      source: string;
      note: string;
      /** OpenStreetMap's data was used: the table credits it (ODbL). */
      osm?: true;
      /** Set and shown, but the owner confirms it: it stays in `verify` (no avalanche region at the point). */
      confirm?: true;
      /** Where this value is checked, beyond the field's own links (`checkLinks`): the base's own height. */
      check?: CheckLink[];
    }
  | { field: VerifiedField; sourced: false; reason: string };

export const sourced = (field: VerifiedField, value: Spot[VerifiedField], source: string, note = '', osm = false, check: CheckLink[] = []): Finding => ({
  field,
  sourced: true,
  value,
  source,
  note,
  ...(osm && { osm: true as const }),
  ...(check.length > 0 && { check }),
});

/** A sourced value the owner still confirms: set and shown, kept in `verify`. */
export const toConfirm = (field: VerifiedField, value: Spot[VerifiedField], source: string, note = ''): Finding => ({
  field,
  sourced: true,
  value,
  source,
  note,
  confirm: true,
});

export const unsourced = (field: VerifiedField, reason: string): Finding => ({ field, sourced: false, reason });

/**
 * A fetch's outcome as the verifiers read it: the JSON, none there (HTTP 404), or why it failed, with the error's
 * JSON when the answer had one (Open-Meteo says why it has no data).
 */
export type Fetched = { kind: 'json'; json: unknown } | { kind: 'missing' } | { kind: 'failed'; reason: string; json?: unknown };
