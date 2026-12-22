import { describe, expect, it } from 'vitest';
import catalogueJson from '../../config/spots.json' with { type: 'json' };
import { DEFAULT_SPOT_CHECK, checkNewSpot, foldName } from './spot-check.ts';
import type { Catalogue, Spot } from './spots.ts';

const catalogue = catalogueJson as Catalogue;
const byId = (id: string) => catalogue.spots.find((s) => s.id === id)!;
// A made-up touring hill in the Swiss Alps, far from every catalogue spot.
const entry = (over: Partial<Spot> = {}): Spot => ({
  id: 'example-peak',
  name: 'Example Peak',
  country: 'CH',
  range: 'Example Alps',
  lat: 46.5,
  lon: 8.0,
  topElevationM: 2400,
  baseElevationM: 1500,
  lifts: false,
  avalanche: { feed: 'CH', region: 'CH-42' },
  dogs: 'unknown',
  ground: 'mixed',
  exposure: ['N'],
  webcams: [],
  verify: ['baseElevationM', 'exposure', 'ground', 'dogs'],
  ...over,
});

describe('checkNewSpot (#272)', () => {
  it('passes a new spot far from all, with no problems', () => {
    expect(checkNewSpot(catalogue, entry())).toEqual({ problems: [], warnings: [], sameName: [], near: [], duplicate: false });
  });

  it('warns when the avalanche region isn’t the one at the point, without failing the check', () => {
    const at07 = { feed: 'AT-07', region: 'AT-07-22' };
    expect(checkNewSpot(catalogue, entry(), DEFAULT_SPOT_CHECK, at07)).toMatchObject({
      problems: [],
      warnings: ['example-peak: avalanche is CH / CH-42 but the point is in AT-07 / AT-07-22'],
    });
    expect(checkNewSpot(catalogue, entry(), DEFAULT_SPOT_CHECK, null).warnings).toEqual(['example-peak: avalanche is CH / CH-42 but no bulletin covers the point']);
    expect(checkNewSpot(catalogue, entry({ avalanche: null }), DEFAULT_SPOT_CHECK, at07).warnings).toEqual(['example-peak: avalanche is null but the point is in AT-07 / AT-07-22']);
  });

  it('is quiet when the region matches, both null too, and when the region files weren’t read', () => {
    expect(checkNewSpot(catalogue, entry(), DEFAULT_SPOT_CHECK, { feed: 'CH', region: 'CH-42' }).warnings).toEqual([]);
    expect(checkNewSpot(catalogue, entry({ avalanche: null }), DEFAULT_SPOT_CHECK, null).warnings).toEqual([]);
    expect(checkNewSpot(catalogue, entry(), DEFAULT_SPOT_CHECK).warnings).toEqual([]);
  });

  it('finds the same name whatever its case and diacritics', () => {
    const check = checkNewSpot(catalogue, entry({ id: 'czarna-gora-2', name: 'czarna gora' }));
    expect(check.sameName).toEqual([{ id: 'czarna-gora', name: 'Czarna Góra' }]);
    expect(check.duplicate).toBe(true);
  });

  it('folds ł, which has no diacritic to strip, and extra spaces', () => {
    expect(foldName('  Kocioł  Łomniczki ')).toBe('kociol lomniczki');
    expect(foldName('Špindlerův Mlýn')).toBe('spindleruv mlyn');
  });

  it('takes a point 1 km from a catalogue spot for a duplicate, listing it with its km, nearest first', () => {
    const pilsko = byId('pilsko');
    const check = checkNewSpot(catalogue, entry({ country: 'PL', avalanche: null, lat: pilsko.lat + 0.009, lon: pilsko.lon }));
    expect(check.duplicate).toBe(true);
    expect(check.near[0]).toEqual({ id: 'pilsko', name: 'Pilsko', km: 1 });
    // Romanka and Rysianka, the hills by Pilsko, are within 10 km too, farther.
    expect(check.near.map((s) => s.id)).toEqual(['pilsko', 'romanka', 'rysianka']);
    const kms = check.near.map((s) => s.km);
    expect(kms).toEqual([...kms].sort((a, b) => a - b));
  });

  it('lists a spot 5 km away without taking it for a duplicate', () => {
    const krippenstein = byId('krippenstein');
    const check = checkNewSpot(catalogue, entry({ country: 'AT', lat: krippenstein.lat + 0.045, lon: krippenstein.lon }));
    expect(check.near).toEqual([{ id: 'krippenstein', name: 'Krippenstein', km: 5 }]);
    expect(check.duplicate).toBe(false);
  });

  it('reports an id the catalogue already has', () => {
    expect(checkNewSpot(catalogue, entry({ id: 'pilsko' })).problems).toEqual(['pilsko: duplicate id']);
  });

  it('reports a base that is not below the top, and only the new entry’s problems', () => {
    expect(checkNewSpot(catalogue, entry({ baseElevationM: 2500 })).problems).toEqual([
      'example-peak: base elevation 2500 m is not below top 2400 m',
    ]);
  });

  it('reports the catalogue’s other checks on the entry: a LiftRadar resort without lifts', () => {
    expect(checkNewSpot(catalogue, entry({ liftradar: 'ch/example' })).problems).toEqual(['example-peak: a LiftRadar resort but no lifts']);
  });

  it('takes its thresholds from the settings', () => {
    const krippenstein = byId('krippenstein');
    const fiveKm = entry({ country: 'AT', lat: krippenstein.lat + 0.045, lon: krippenstein.lon });
    expect(checkNewSpot(catalogue, fiveKm, { ...DEFAULT_SPOT_CHECK, duplicateWithinKm: 6 }).duplicate).toBe(true);
    expect(checkNewSpot(catalogue, fiveKm, { ...DEFAULT_SPOT_CHECK, listWithinKm: 4 }).near).toEqual([]);
  });
});
