import { describe, expect, it } from 'vitest';
import { highestLiftTopM, liftFindings, pisteKmFrom } from './lifts.ts';
import { topToCompare } from './top.ts';

// Trimmed from LiftRadar's Szrenica files (23 Dec 2026): a resort's own file and its details.
const resort = (over: Record<string, unknown> = {}) => ({
  id: 'szklarska-poreba-szrenica',
  slopes: { open: 1, total: 5, open_km: 1.6, total_km: 11 },
  slopes_by_difficulty: { other: { total: 5, total_km: null } },
  source_details: {
    conditions: [{ url: 'https://skiarenaszrenica.pl/', attribution_required: null }],
    resort_info: [{ url: 'https://www.openstreetmap.org/copyright', attribution_required: null }],
  },
  ...over,
});
const details = {
  fetched_at: '2026-12-23T08:21:46+01:00',
  lifts: [{ name: 'Szrenica I' }, { name: 'Szrenica II' }, { name: 'Baby lift' }],
  slopes: [{ name: 'FIS', map_length_m: 1940 }, { name: 'PUCHATEK', map_length_m: 1720 }, { name: 'HALA SZRENICKA', map_length_m: null }],
  bottom: { lat: 50.81767, lon: 15.51973, elevation_m: 703 },
};
const json = (j: unknown) => ({ kind: 'json' as const, json: j });

describe('pisteKmFrom (#273)', () => {
  it('takes the resort’s total first', () => {
    expect(pisteKmFrom(resort(), details)).toEqual({ km: 11, from: 'resort' });
  });

  it('then the sum of its difficulties, only when every one has km', () => {
    const byDifficulty = { easy: { total_km: 2.04 }, intermediate: { total_km: 3 } };
    expect(pisteKmFrom(resort({ slopes: {}, slopes_by_difficulty: byDifficulty }), details)).toEqual({ km: 5, from: 'difficulty' });
    expect(pisteKmFrom(resort({ slopes: {}, slopes_by_difficulty: { ...byDifficulty, difficult: { total_km: null } } }), details)).toEqual({ km: 3.7, from: 'map' });
  });

  it('then the routes’ map lengths, to 0.1 km; null when nothing gives it', () => {
    expect(pisteKmFrom(null, details)).toEqual({ km: 3.7, from: 'map' });
    expect(pisteKmFrom(null, { slopes: [] })).toBeNull();
  });
});

describe('highestLiftTopM (#412)', () => {
  it('takes the highest lift top, a lift’s map top when its own is null', () => {
    const lifts = [{ top_m: 1900, map_top_m: 1890 }, { top_m: null, map_top_m: 2411 }, { top_m: 0, map_top_m: null }, { name: 'no heights' }];
    expect(highestLiftTopM(json({ lifts }))).toBe(2411);
  });

  it('is null with no lifts, no heights, or no details', () => {
    expect(highestLiftTopM(json({ lifts: [] }))).toBeNull();
    expect(highestLiftTopM(json({ lifts: [{ top_m: null, map_top_m: null }] }))).toBeNull();
    expect(highestLiftTopM(json(details))).toBeNull();
    expect(highestLiftTopM({ kind: 'missing' })).toBeNull();
    expect(highestLiftTopM({ kind: 'failed', reason: 'timed out' })).toBeNull();
  });
});

describe('liftFindings (#273)', () => {
  it('sources the base, the lifts and the km, crediting LiftRadar and its sources, OpenStreetMap among them', () => {
    const [base, lifts, km] = liftFindings('pl/szklarska-poreba-szrenica', json(resort()), json(details), 1362);
    expect(base).toMatchObject({ field: 'baseElevationM', sourced: true, value: 703, source: 'https://liftradar.eu/json/pl/szklarska-poreba-szrenica.details.json', osm: true });
    expect(base!.sourced && base!.note).toContain('LiftRadar (liftradar.eu), skiarenaszrenica.pl, openstreetmap.org');
    expect(lifts).toMatchObject({ field: 'liftCount', sourced: true, value: 3 });
    expect(km).toMatchObject({ field: 'pisteKm', sourced: true, value: 11, source: 'https://liftradar.eu/json/pl/szklarska-poreba-szrenica.json' });
  });

  it('leaves each field to verify when its file fails, never crashing', () => {
    const [base, lifts, km] = liftFindings('pl/x', { kind: 'failed', reason: 'timed out' }, { kind: 'missing' }, 1362);
    expect(base).toEqual({ field: 'baseElevationM', sourced: false, reason: "LiftRadar's details file is not there" });
    expect(lifts!.sourced).toBe(false);
    expect(km).toEqual({ field: 'pisteKm', sourced: false, reason: "LiftRadar's resort file could not be read (timed out)" });
  });

  it('compares the bottom with the top the run writes, the point’s height (#412)', () => {
    expect(liftFindings('pl/x', json(resort()), json(details), 1362)[0]!.sourced).toBe(true);
    expect(liftFindings('pl/x', json(resort()), json(details), topToCompare(702.6, 1362))[0]!.sourced).toBe(false);
  });

  it('never takes a bottom that isn’t below the top', () => {
    const [base] = liftFindings('pl/x', json(resort()), json(details), 700);
    expect(base!.sourced).toBe(false);
  });
});
