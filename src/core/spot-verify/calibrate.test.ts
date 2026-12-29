import { describe, expect, it } from 'vitest';
import catalogueJson from '../../../config/spots.json' with { type: 'json' };
import type { Catalogue } from '../spots.ts';
import { agreement, agrees, weakOf } from './calibrate.ts';
import { sourced, unsourced } from './finding.ts';

const szrenica = (catalogueJson as Catalogue).spots.find((s) => s.id === 'szrenica')!;

describe('the calibration (#273)', () => {
  it('counts numbers within their tolerance, sides sharing one, the rest exactly', () => {
    // Szrenica: base 690, 12 km, 8 lifts, N, PL-01.
    expect(agrees('baseElevationM', 703, szrenica)).toBe(true);
    expect(agrees('baseElevationM', 900, szrenica)).toBe(false);
    expect(agrees('pisteKm', 10, szrenica)).toBe(true);
    expect(agrees('pisteKm', 9.5, szrenica)).toBe(false);
    expect(agrees('liftCount', 9, szrenica)).toBe(true);
    expect(agrees('exposure', ['NE', 'N'], szrenica)).toBe(true);
    expect(agrees('exposure', ['S'], szrenica)).toBe(false);
    expect(agrees('avalanche', { feed: 'PL', region: 'PL-01' }, szrenica)).toBe(true);
    expect(agrees('dogs', 'unknown', szrenica)).toBe(false);
  });

  it('counts a top within 50 m either way (#412)', () => {
    const top = szrenica.topElevationM;
    expect(agrees('topElevationM', top + 50, szrenica)).toBe(true);
    expect(agrees('topElevationM', top - 50, szrenica)).toBe(true);
    expect(agrees('topElevationM', top + 51, szrenica)).toBe(false);
    expect(agrees('topElevationM', top - 51, szrenica)).toBe(false);
  });

  it('rates each field by how many of the spots it sourced agree, and names the weak ones', () => {
    const rows = agreement([
      { spot: szrenica, findings: [sourced('ground', 'grassy', 'x'), sourced('dogs', 'unknown', 'x'), unsourced('exposure', 'x')] },
      { spot: { ...szrenica, id: 'other' }, findings: [sourced('ground', 'rocky', 'x'), sourced('dogs', 'unknown', 'x')] },
    ]);
    expect(rows.find((r) => r.field === 'ground')).toEqual({ field: 'ground', spots: 2, sourced: 2, agree: 1 });
    expect(rows.find((r) => r.field === 'exposure')).toEqual({ field: 'exposure', spots: 2, sourced: 0, agree: 0 });
    // ground agrees on 1 of 2 (50%), dogs on none: both under 80%, the owner's bar (#273).
    expect(weakOf(rows)).toEqual(['ground', 'dogs']);
    expect(weakOf([{ field: 'ground', spots: 5, sourced: 5, agree: 4 }])).toEqual([]);
    expect(weakOf([{ field: 'ground', spots: 5, sourced: 5, agree: 3 }])).toEqual(['ground']);
  });
});
