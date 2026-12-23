import { describe, expect, it } from 'vitest';
import { applyFindings } from '../spot-verify.ts';
import type { Spot } from '../spots.ts';
import { verifyAvalanche } from './avalanche.ts';

// A made-up spot, only for applyFindings.
const entry: Spot = {
  id: 'example-peak', name: 'Example Peak', country: 'PL', range: 'Example Range', lat: 50, lon: 16,
  topElevationM: 1400, baseElevationM: 800, lifts: false, avalanche: null, dogs: 'unknown', ground: 'grassy',
  exposure: ['N'], webcams: [],
};

// A trimmed CAAML v6 file: one bulletin, its regions and validity.
const bulletin = (regions: string[]) => ({
  kind: 'json' as const,
  json: { bulletins: [{ regions: regions.map((regionID) => ({ regionID })), validTime: { startTime: '2026-12-22T16:00:00Z', endTime: '2026-12-23T16:00:00Z' }, dangerRatings: [] }] },
});
const region = { feed: 'AT-07', region: 'AT-07-22' };
const MAP = 'https://gitlab.com/eaws/eaws-regions';

describe('verifyAvalanche (#273)', () => {
  it('takes the region at the point when the day’s bulletin names it, linking the bulletin', () => {
    expect(verifyAvalanche(region, bulletin(['AT-07-21', 'AT-07-22']), '2026-12-23', MAP)).toMatchObject({
      field: 'avalanche',
      sourced: true,
      value: region,
      source: 'https://static.avalanche.report/eaws_bulletins/2026-12-23/2026-12-23-AT-07.json',
    });
  });

  it('leaves it to verify in season when the bulletin doesn’t name the region: never softened', () => {
    expect(verifyAvalanche(region, bulletin(['AT-07-21']), '2026-12-23', MAP)).toEqual({ field: 'avalanche', sourced: false, reason: "the AT-07 bulletin of 2026-12-23 doesn't name AT-07-22" });
  });

  it('takes the region map alone off-season, when there is no bulletin that day, and says so', () => {
    const f = verifyAvalanche(region, { kind: 'missing' }, '2026-06-23', MAP);
    expect(f).toMatchObject({ sourced: true, value: region, source: MAP });
    expect(f.sourced && f.note).toContain('off-season');
  });

  it('sets null where no EAWS region covers the point, for the owner to confirm: a border gap never hides it', () => {
    expect(verifyAvalanche(null, null, '2026-12-23', MAP)).toMatchObject({ sourced: true, value: null, source: 'no EAWS region at the point', confirm: true });
    const v = applyFindings({ ...entry, avalanche: { feed: 'PL', region: 'PL-01' }, verify: [] }, [verifyAvalanche(null, null, '2026-12-23', MAP)], { weakFields: [] });
    expect(v.entry).toMatchObject({ avalanche: null, verify: ['avalanche'] });
    expect(v.rows[0]!.note).toContain('the owner confirms it');
  });

  it('leaves it to verify when the bulletin fails, is unreadable, or the region files are missing', () => {
    expect(verifyAvalanche(region, { kind: 'failed', reason: 'timed out' }, '2026-12-23', MAP)).toEqual({ field: 'avalanche', sourced: false, reason: 'the AT-07 bulletin could not be read (timed out)' });
    expect(verifyAvalanche(region, { kind: 'json', json: { nonsense: true } }, '2026-12-23', MAP).sourced).toBe(false);
    expect(verifyAvalanche(undefined, null, '2026-12-23', MAP)).toEqual({ field: 'avalanche', sourced: false, reason: 'the EAWS region files could not be read' });
  });
});
