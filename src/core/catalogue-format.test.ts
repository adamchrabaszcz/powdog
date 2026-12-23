import { describe, expect, it } from 'vitest';
import catalogueJson from '../../config/spots.json' with { type: 'json' };
import modelsJson from '../../config/models.json' with { type: 'json' };
import { type ModelsFile, addIconD2Gap, addSpot, formatModels, formatSpots } from './catalogue-format.ts';
import type { Catalogue, Spot } from './spots.ts';

// The byte-for-byte check on the real files is in src/cli/spot-add.test.ts: the core's tests read no files.
const catalogue = catalogueJson as Catalogue;
const entry = (over: Partial<Spot>): Spot => ({ ...catalogue.spots[0]!, id: 'example-peak', name: 'Example Peak', ...over });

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
    expect(ids.indexOf('example-peak')).toBe(ids.indexOf('ramzova') + 1);
    const sk = addSpot(catalogue, entry({ country: 'SK' })).spots.map((s) => s.id);
    expect(sk.indexOf('example-peak')).toBe(sk.indexOf('jasna-chopok') + 1);
  });

  it('puts it at the end for a country the catalogue hasn’t got, and leaves the catalogue as it was', () => {
    const ids = addSpot(catalogue, entry({ country: 'CH' })).spots.map((s) => s.id);
    expect(ids.at(-1)).toBe('example-peak');
    expect(catalogue.spots.some((s) => s.id === 'example-peak')).toBe(false);
  });

  it('writes its fields in the catalogue’s order, whatever order the comment had them in', () => {
    const { id, name, ...rest } = entry({ country: 'CH' });
    const added = addSpot(catalogue, { ...rest, name, id } as Spot).spots.at(-1)!;
    expect(Object.keys(added)).toEqual(Object.keys(catalogue.spots[0]!));
  });
});

describe('addIconD2Gap (#273)', () => {
  it('lists the spot in notAt of ICON-D2 and its ensemble, in the catalogue’s order, nothing else changed', () => {
    const added = addSpot(catalogue, entry({ country: 'PL' }));
    const models = addIconD2Gap(modelsJson as ModelsFile, 'example-peak', added);
    const notAt = models.expectedGaps.icon_d2!.notAt;
    expect(notAt.indexOf('example-peak')).toBe(notAt.indexOf('hala-gasienicowa') + 1);
    expect(models.expectedGaps.icon_d2_eps!.notAt).toEqual(notAt);
    expect(models.expectedGaps.icon_eu).toEqual(modelsJson.expectedGaps.icon_eu);
    expect(Object.keys(models.expectedGaps.icon_d2!)).toEqual(Object.keys(modelsJson.expectedGaps.icon_d2));
  });
});
