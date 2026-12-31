import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import manifest from '../../config/tours-builds.json' with { type: 'json' };
import schema from '../../config/tours-builds.schema.json' with { type: 'json' };
import { RUN_ID, TOURS_BUILD_FIELDS, TOURS_BUILD_REQUIRED, type SplitLoop, type ToursBuild, buildKey, liveBuild, splitTours } from './tours-builds.ts';

// The tours builds' manifest (#353, ADR 0025): one shape for the command that writes it and the Worker that reads it.

const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
const LOOP: SplitLoop = { steepestDeg: 27, aspects: ['N', 'NE'], dogBan: false, startM: 850, topM: 1557 };
const BUILD: ToursBuild = {
  run: '20512345678',
  key: buildKey('20512345678', 'pilsko'),
  bytes: 812_345,
  sha256: 'ab'.repeat(32),
  osmDate: '2026-12-20T08:00:00Z',
  loops: 12,
  split: [LOOP],
};

describe('config/tours-builds.json (#353)', () => {
  it('matches its schema, each entry at the key buildKey gives its run and spot, however many builds it names', () => {
    const ok = validate(manifest);
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
    for (const [id, build] of Object.entries(manifest.spots as Record<string, ToursBuild>)) expect(build.key).toBe(buildKey(build.run, id));
  });

  it('has the fields of the type, in the schema and in the code', () => {
    expect([...schema.$defs.build.required].sort()).toEqual([...TOURS_BUILD_REQUIRED].sort());
    expect(Object.keys(schema.$defs.build.properties).sort()).toEqual([...TOURS_BUILD_FIELDS].sort());
    expect(Object.keys(BUILD).sort()).toEqual([...TOURS_BUILD_FIELDS].sort());
    expect(Object.keys(schema.$defs.splitLoop.properties).sort()).toEqual(Object.keys(LOOP).sort());
    expect([...schema.$defs.splitLoop.required].sort()).toEqual(Object.keys(LOOP).sort());
  });

  it('takes a build as the command writes it, its key from buildKey, with or without its split loops (#340)', () => {
    expect(validate({ spots: { pilsko: BUILD } })).toBe(true);
    const { split: _, ...old } = BUILD;
    expect(validate({ spots: { pilsko: old } })).toBe(true);
    expect(validate({ spots: { pilsko: { ...BUILD, split: [] } } })).toBe(true);
    expect(BUILD.key).toBe('builds/20512345678/pilsko.json');
  });

  it('refuses a split loop with a field missing, misspelt or out of range (#340)', () => {
    const { topM: _, ...noTop } = LOOP;
    for (const bad of [noTop, { ...LOOP, aspect: ['N'] }, { ...LOOP, aspects: ['flat'] }, { ...LOOP, dogBan: 'no' }, { ...LOOP, steepestDeg: 95 }])
      expect(validate({ spots: { pilsko: { ...BUILD, split: [bad] } } }), JSON.stringify(bad)).toBe(false);
  });

  it('refuses a key out of builds/<run>/, a spot that is no id, a bad hash or a misspelt field', () => {
    for (const bad of [
      { pilsko: { ...BUILD, key: 'builds/../pilsko.json' } },
      { pilsko: { ...BUILD, key: 'other/1/pilsko.json' } },
      { pilsko: { ...BUILD, run: '../1' } },
      { '../x': BUILD },
      { pilsko: { ...BUILD, sha256: 'xyz' } },
      { pilsko: { ...BUILD, loop: 1 } },
      { pilsko: { ...BUILD, bytes: 0 } },
    ])
      expect(validate({ spots: bad }), JSON.stringify(bad)).toBe(false);
  });
});

describe('RUN_ID and liveBuild', () => {
  it('lets only a run id between builds/ and the file', () => {
    for (const ok of ['1', '20512345678']) expect(RUN_ID.test(ok), ok).toBe(true);
    for (const bad of ['', '0', '01', '1/2', '..', '1a']) expect(RUN_ID.test(bad), bad).toBe(false);
  });

  it('is a spot’s own entry or null, never an inherited name', () => {
    expect(liveBuild({ spots: { pilsko: BUILD } }, 'pilsko')).toEqual(BUILD);
    for (const id of ['praded', 'constructor', '__proto__', 'toString']) expect(liveBuild({ spots: { pilsko: BUILD } }, id), id).toBeNull();
  });
});

describe('splitTours (#340)', () => {
  it('gives each spot’s split loops, only of the builds that carry them', () => {
    const { split: _, ...old } = BUILD;
    expect(splitTours({ spots: { pilsko: BUILD, praded: old, szrenica: { ...BUILD, split: [] } } })).toEqual({ pilsko: [LOOP], szrenica: [] });
    expect(splitTours({ spots: {} })).toEqual({});
  });
});
