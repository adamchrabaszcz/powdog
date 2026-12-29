// How well the verifiers agree with the catalogue (#273, ADR 0022): every catalogue spot run as if new, each
// sourced value compared with the owner's. Too little agreement makes a field weak (`weakFields`). No I/O.

import type { Spot } from '../spots.ts';
import { type Finding, VERIFIED_FIELDS, type VerifiedField } from './finding.ts';

/** How close a number must be to count as agreeing. */
export const TOLERANCE = {
  /** m either way. */
  topElevationM: 50,
  /** m either way. */
  baseElevationM: 150,
  /** A share of the catalogue's km either way. */
  pisteKmShare: 0.2,
  /** Lifts either way. */
  liftCount: 1,
} as const;

/** Whether a sourced value agrees with the catalogue's: numbers within `TOLERANCE`, sides when they share one, the rest exactly. */
export function agrees(field: VerifiedField, found: unknown, spot: Spot): boolean {
  const known = spot[field];
  if (field === 'topElevationM') return typeof found === 'number' && Math.abs(found - spot.topElevationM) <= TOLERANCE.topElevationM;
  if (field === 'baseElevationM') return typeof found === 'number' && Math.abs(found - spot.baseElevationM) <= TOLERANCE.baseElevationM;
  if (field === 'pisteKm') return typeof found === 'number' && typeof known === 'number' && Math.abs(found - known) <= known * TOLERANCE.pisteKmShare;
  if (field === 'liftCount') return typeof found === 'number' && typeof known === 'number' && Math.abs(found - known) <= TOLERANCE.liftCount;
  if (field === 'exposure') return Array.isArray(found) && found.some((side) => spot.exposure.includes(side));
  return JSON.stringify(found) === JSON.stringify(known);
}

export interface FieldAgreement {
  field: VerifiedField;
  /** Spots the field applies to (pisteKm and liftCount: lift spots with a catalogue value). */
  spots: number;
  sourced: number;
  agree: number;
}

/** Per field: how many spots it was sourced for, and how many of those agree. */
export function agreement(results: { spot: Spot; findings: Finding[] }[]): FieldAgreement[] {
  return VERIFIED_FIELDS.map((field) => {
    const applies = results.filter(({ spot }) => spot[field] !== undefined);
    const found = applies.flatMap(({ spot, findings }) => findings.filter((f) => f.field === field && f.sourced).map((f) => ({ spot, f })));
    return {
      field,
      spots: applies.length,
      sourced: found.length,
      agree: found.filter(({ spot, f }) => f.sourced && agrees(field, f.value, spot)).length,
    };
  });
}

/**
 * Fields that agree on under `minShare` of the spots they were sourced for: the ones to make weak. 0.8 (#273, the
 * owner's call): a field opens a pull request by itself only when it's right about four times in five.
 */
export const weakOf = (rows: FieldAgreement[], minShare = 0.8): VerifiedField[] => rows.filter((r) => r.sourced > 0 && r.agree / r.sourced < minShare).map((r) => r.field);
