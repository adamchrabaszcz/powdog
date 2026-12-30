import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import names from '../../config/tours-names.json' with { type: 'json' };
import schema from '../../config/tours-names.schema.json' with { type: 'json' };
import { NAMED_LOOP_FIELDS, type NamedLoop, lastNamesOf, namedLoops, namesOf } from './tours-names.ts';
import { NAMES_VERSION } from './tours/loop-names.ts';
import type { ToursFile } from './tours/tours-file.ts';

// The loops' last names (#443): one shape for the manifest command that writes them and the build that reads them.

const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
const LOOP: NamedLoop = { mode: 'split', name: 'Example Peak – Example Village S', side: 'S', line: [[19.1234, 49.5678], [19.1244, 49.5578]] };

/** A tours file with these `loop-main` lines (3D, as built) and one other layer's. */
const fileWith = (...mains: { mode: string; name: string; side: string; coordinates: number[][] }[]): ToursFile =>
  ({
    type: 'FeatureCollection',
    meta: {} as ToursFile['meta'],
    features: [
      ...mains.map((m) => ({ type: 'Feature', properties: { layer: 'loop-main', source: 'x', mode: m.mode, name: m.name, nameSide: m.side }, geometry: { type: 'LineString', coordinates: m.coordinates } })),
      { type: 'Feature', properties: { layer: 'loop-out', source: 'x' }, geometry: { type: 'LineString', coordinates: [[19, 49, 900], [19.1, 49, 880]] } },
    ],
  }) as ToursFile;

describe('config/tours-names.json (#443)', () => {
  it('matches its schema, at the naming rules’ version', () => {
    const ok = validate(names);
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
    expect(names.version).toBe(NAMES_VERSION);
    expect(namesOf(names)).not.toBeNull();
  });

  it('has the fields of the type, in the schema and in the code', () => {
    expect([...schema.$defs.loop.required].sort()).toEqual([...NAMED_LOOP_FIELDS].sort());
    expect(Object.keys(schema.$defs.loop.properties).sort()).toEqual([...NAMED_LOOP_FIELDS].sort());
    expect(Object.keys(LOOP).sort()).toEqual([...NAMED_LOOP_FIELDS].sort());
  });

  it('takes a spot’s loops as the command writes them, and refuses a bad mode, name, side, line or spot', () => {
    expect(validate({ version: 1, spots: { pilsko: [LOOP], empty: [] } })).toBe(true);
    for (const bad of [{ pilsko: [{ ...LOOP, mode: 'walk' }] }, { pilsko: [{ ...LOOP, name: '' }] }, { pilsko: [{ ...LOOP, side: 'SE' }] }, { pilsko: [{ ...LOOP, line: [[19, 49]] }] }, { pilsko: [{ ...LOOP, extra: 1 }] }, { '../x': [LOOP] }])
      expect(validate({ version: 1, spots: bad }), JSON.stringify(bad)).toBe(false);
  });
});

describe('namesOf and lastNamesOf', () => {
  it('reads a names file, and gives a spot its loops with the file’s version', () => {
    const read = namesOf({ $schema: './tours-names.schema.json', version: 1, spots: { pilsko: [LOOP] } });
    expect(read).toEqual({ version: 1, spots: { pilsko: [LOOP] } });
    expect(lastNamesOf(read, 'pilsko')).toEqual({ version: 1, loops: [LOOP] });
    for (const id of ['praded', 'constructor', '__proto__']) expect(lastNamesOf(read, id), id).toBeNull();
    expect(lastNamesOf(null, 'pilsko')).toBeNull();
  });

  it('is no names for a file that isn’t one, never a crash', () => {
    for (const bad of [null, 'text', [], {}, { version: '1', spots: {} }, { version: 1 }, { version: 1, spots: [] }, { version: 1, spots: { pilsko: LOOP } }, { version: 1, spots: { pilsko: [{ ...LOOP, mode: 'walk' }] } }, { version: 1, spots: { pilsko: [{ ...LOOP, side: undefined }] } }, { version: 1, spots: { pilsko: [{ ...LOOP, line: [[19, 'x'], [19, 49]] }] } }, { version: 1, spots: { 'Bad Id': [LOOP] } }])
      expect(namesOf(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe('namedLoops', () => {
  it('keeps each descent’s mode, name and side, its line 2D, simplified to 25 m and rounded to 4 decimals', () => {
    // a straight line of five points, one 10 m off it, then a bend: the straight middle points go, the bend stays
    const file = fileWith(
      { mode: 'split', name: 'Example Peak S', side: 'S', coordinates: [[19, 49.01, 1500], [19.000123456, 49.009, 1450], [19, 49.008, 1400], [19, 49.007, 1350], [19.01, 49.007, 1300]] },
      { mode: 'lift', name: 'Example Peak N', side: 'N', coordinates: [[19.123456, 49.000001, 1500], [19.123459, 49.000004, 1490]] },
    );
    expect(namedLoops(file)).toEqual([
      { mode: 'split', name: 'Example Peak S', side: 'S', line: [[19, 49.01], [19, 49.007], [19.01, 49.007]] },
      // rounding makes the two ends one point: both are kept
      { mode: 'lift', name: 'Example Peak N', side: 'N', line: [[19.1235, 49], [19.1235, 49]] },
    ]);
  });

  it('is none for a file without loops', () => {
    expect(namedLoops(fileWith())).toEqual([]);
  });
});
