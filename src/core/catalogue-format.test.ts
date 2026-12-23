import { describe, expect, it } from 'vitest';
import { type ModelsFile, addIconD2Gap, addSpot, formatModels, formatSpots, replaceSpot } from './catalogue-format.ts';
import { type Catalogue, SPOT_FIELDS, type Spot } from './spots.ts';

// A made-up catalogue and models file, never config/'s (#305): `npm run spot-add` writes the new spot into those
// before the accept runs these tests, so tests that assumed today's catalogue failed on the very spot being added.
// The byte-for-byte check on the real files is in src/cli/spot-add.test.ts.
const spot = (id: string, country: Spot['country']): Spot => ({
  id,
  name: id,
  country,
  range: 'Example Range',
  lat: 49.5,
  lon: 20.1,
  topElevationM: 1500,
  baseElevationM: 900,
  lifts: false,
  avalanche: null,
  dogs: 'unknown',
  ground: 'mixed',
  exposure: ['N'],
  webcams: [],
});
const catalogue: Catalogue = { spots: [spot('pl-first', 'PL'), spot('pl-last', 'PL'), spot('cz-last', 'CZ'), spot('sk-last', 'SK')] };
const models: ModelsFile = {
  expectedGaps: {
    icon_d2: { notAt: ['pl-first', 'pl-last', 'sk-last'], pastStartsWithinDays: 7, forecastEndsHours: { min: 30, max: 60 } },
    icon_d2_eps: { notAt: ['pl-first', 'pl-last', 'sk-last'] },
    icon_eu: { notAt: [], pastStartsWithinDays: 7 },
  },
};
const entry = (over: Partial<Spot>): Spot => ({ ...spot('example-peak', 'PL'), name: 'Example Peak', ...over });

describe('formatSpots and formatModels (#273)', () => {
  it('puts an object of plain values, and a list of them, on one line; the rest one entry per line', () => {
    expect(formatModels({ expectedGaps: { m: { notAt: ['a', 'b'], forecastEndsHours: { min: 1, max: 2 } } } })).toBe(
      '{\n  "expectedGaps": {\n    "m": {\n      "notAt": ["a", "b"],\n      "forecastEndsHours": { "min": 1, "max": 2 }\n    }\n  }\n}\n',
    );
    expect(formatSpots({ spots: [] })).toBe('{\n  "spots": []\n}\n');
  });
});

describe('addSpot (#273)', () => {
  it('puts the new spot after the last spot of its country', () => {
    const ids = addSpot(catalogue, entry({ country: 'CZ' })).spots.map((s) => s.id);
    expect(ids).toEqual(['pl-first', 'pl-last', 'cz-last', 'example-peak', 'sk-last']);
    const pl = addSpot(catalogue, entry({ country: 'PL' })).spots.map((s) => s.id);
    expect(pl.indexOf('example-peak')).toBe(pl.indexOf('pl-last') + 1);
  });

  it('puts it at the end for a country the catalogue hasn’t got, and leaves the catalogue as it was', () => {
    const ids = addSpot(catalogue, entry({ country: 'CH' })).spots.map((s) => s.id);
    expect(ids.at(-1)).toBe('example-peak');
    expect(catalogue.spots.some((s) => s.id === 'example-peak')).toBe(false);
  });

  it('writes its fields in the catalogue’s order, whatever order the comment had them in', () => {
    const { id, name, ...rest } = entry({ country: 'CH' });
    const added = addSpot(catalogue, { ...rest, name, id } as Spot).spots.at(-1)!;
    expect(Object.keys(added)).toEqual(SPOT_FIELDS.filter((f) => f in added));
    expect(Object.keys(added).slice(0, 2)).toEqual(['id', 'name']);
  });
});

describe('replaceSpot (#309)', () => {
  it('replaces the spot of the entry’s id where it is, in the catalogue’s field order, and nothing else', () => {
    const { id, ...rest } = { ...spot('pl-last', 'PL'), ground: 'rocky' as const };
    const out = replaceSpot(catalogue, { ...rest, id } as Spot)!;
    expect(out.spots.map((s) => s.id)).toEqual(catalogue.spots.map((s) => s.id));
    expect(out.spots[1]).toMatchObject({ id: 'pl-last', ground: 'rocky' });
    expect(Object.keys(out.spots[1]!)).toEqual(SPOT_FIELDS.filter((f) => f in out.spots[1]!));
    expect(out.spots[0]).toBe(catalogue.spots[0]);
    expect(catalogue.spots[1]!.ground).toBe('mixed');
  });

  it('is null for an id the catalogue hasn’t got', () => {
    expect(replaceSpot(catalogue, spot('elsewhere', 'PL'))).toBeNull();
  });
});

describe('addIconD2Gap (#273)', () => {
  it('lists the spot in notAt of ICON-D2 and its ensemble, in the catalogue’s order, nothing else changed', () => {
    const added = addSpot(catalogue, entry({ country: 'PL' }));
    const out = addIconD2Gap(models, 'example-peak', added);
    const notAt = out.expectedGaps.icon_d2!.notAt;
    expect(notAt).toEqual(['pl-first', 'pl-last', 'example-peak', 'sk-last']);
    expect(out.expectedGaps.icon_d2_eps!.notAt).toEqual(notAt);
    expect(out.expectedGaps.icon_eu).toEqual(models.expectedGaps.icon_eu);
    expect(Object.keys(out.expectedGaps.icon_d2!)).toEqual(Object.keys(models.expectedGaps.icon_d2!));
  });

  it('still works with today’s spot already added, as when the accept runs these tests (#305)', () => {
    // Turbacz's case: a Polish spot added after the last one, then another.
    const once = addSpot(catalogue, entry({ id: 'turbacz', country: 'PL' }));
    const gaps = addIconD2Gap(models, 'turbacz', once);
    const twice = addSpot(once, entry({ country: 'PL' }));
    expect(addIconD2Gap(gaps, 'example-peak', twice).expectedGaps.icon_d2!.notAt).toEqual(['pl-first', 'pl-last', 'turbacz', 'example-peak', 'sk-last']);
  });
});
