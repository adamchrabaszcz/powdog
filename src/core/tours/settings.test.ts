import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import toursJson from '../../../config/tours.json' with { type: 'json' };
import schema from '../../../config/tours.schema.json' with { type: 'json' };
import { DEFAULT_TOURS, settingsHash } from './settings.ts';

const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);

describe('config/tours.json (#337)', () => {
  it('matches its schema', () => {
    const ok = validate(toursJson);
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it('is the code’s defaults, and the schema names every setting the code has', () => {
    const { $schema: _, ...settings } = toursJson;
    expect(DEFAULT_TOURS).toEqual(settings);
    expect(Object.keys(schema.properties).filter((k) => k !== '$schema').sort()).toEqual(Object.keys(DEFAULT_TOURS).sort());
    for (const [group, value] of Object.entries(DEFAULT_TOURS)) {
      if (typeof value !== 'object' || Array.isArray(value)) continue;
      const props = (schema.properties as Record<string, { properties?: Record<string, unknown> }>)[group]?.properties;
      expect(Object.keys(props ?? {}).sort(), group).toEqual(Object.keys(value).sort());
    }
  });

  it('rejects a misspelt setting, a share over 1 and a way out without its limit', () => {
    expect(validate({ ...toursJson, aeraKm: 6 })).toBe(false);
    expect(validate({ ...toursJson, loops: { ...toursJson.loops, minTopShare: 1.5 } })).toBe(false);
    const { maxEffortOutM: _, ...split } = toursJson.wayOut.split;
    expect(validate({ ...toursJson, wayOut: { ...toursJson.wayOut, split } })).toBe(false);
  });

  it('keeps the decisions: 8 km, 30/35/40°, a one-cell closing, beside within 25 m for 50 m, car parks within 400 m', () => {
    expect(DEFAULT_TOURS.areaKm).toBe(8);
    // tours-3 (#346): descents avoid terrain over 45°, the steepest held over 60 m, meta.box
    expect(DEFAULT_TOURS.method).toBe('tours-3');
    expect(DEFAULT_TOURS.steep).toEqual({ classesDeg: [30, 35, 40], closingCells: 1, smoothPasses: 3 });
    expect(DEFAULT_TOURS.beside).toEqual({ withinM: 25, minM: 50 });
    expect(DEFAULT_TOURS.bases.mergeM).toBe(400);
    expect(DEFAULT_TOURS.loops.maxParkElevM).toBe(1100);
  });

  it('names a top from its descent’s first 300 m within 1 km, a bottom within 1.5 km of its base, a stream within 300 m, twins by a trail within 50 m (#426)', () => {
    expect(DEFAULT_TOURS.facts).toMatchObject({ topSpanM: 300, topNameWithinM: 1000, bottomNameWithinM: 1500, viaWithinM: 300, trailWithinM: 50 });
    expect(validate({ ...toursJson, facts: { ...toursJson.facts, viaWithinM: -1 } })).toBe(false);
    expect(validate({ ...toursJson, facts: { ...toursJson.facts, trailWithinM: -1 } })).toBe(false);
    expect(validate({ ...toursJson, facts: { ...toursJson.facts, topSpanM: -1 } })).toBe(false);
    const { bottomNameWithinM: _, ...facts } = toursJson.facts;
    expect(validate({ ...toursJson, facts })).toBe(false);
  });

  it('makes lift systems by their stations within 150 m and pistes within 40 m, stations within 60 m of them, in metres (#447)', () => {
    expect(DEFAULT_TOURS.loops).toMatchObject({ liftLinkM: 150, stationPisteM: 60, pisteJoinM: 40 });
    expect('liftLinkCells' in DEFAULT_TOURS.loops).toBe(false);
  });

  it('gives a lift base’s second way down no share floor, split’s 15%, both 100 runs (#447)', () => {
    expect(DEFAULT_TOURS.loops).toMatchObject({ liftGroupMinShare: 0, groupMinShare: 0.15, groupMinRuns: 100 });
  });

  it('takes a loop’s steepest over 60 m of its descent (#346)', () => {
    expect(DEFAULT_TOURS.facts.steepStretchM).toBe(60);
    expect(validate({ ...toursJson, facts: { ...toursJson.facts, steepStretchM: -1 } })).toBe(false);
    const { steepStretchM: _, ...facts } = toursJson.facts;
    expect(validate({ ...toursJson, facts })).toBe(false);
  });

  it('keeps runs out of terrain over 45° (#346), ways up over 45° too', () => {
    expect(DEFAULT_TOURS.runs.maxSlopeDeg).toBe(45);
    expect(DEFAULT_TOURS.up.maxSlopeDeg).toBe(45);
  });

  it('leans runs to earlier marks at weight 2 (#425): stronger let the seed pick the loops', () => {
    expect(DEFAULT_TOURS.runs.markWeight).toBe(2);
  });

  it('keeps the ski area’s rule (#350): lifts within 1.5 km rising 100 m, 250 m outlets capped at 1.5 km, a 500 m margin, no heat within 40 m of a piste or under 10°', () => {
    expect(DEFAULT_TOURS.area).toEqual({
      startWithinM: 4000,
      topMatchM: 150,
      peakMatchM: 30,
      seedLiftM: 1500,
      liftMinRiseM: 100,
      outletM: 250,
      capM: 1500,
      liftBaseM: 150,
      splitNearM: 300,
      corridorM: 300,
      villageM: 1500,
      hereM: 1000,
      marginM: 500,
      keepPlacesM: 500,
    });
    expect(DEFAULT_TOURS.heat).toEqual({ pisteM: 40, flatDeg: 10 });
  });
});

describe('settingsHash', () => {
  it('is the same for the same settings and changes with any of them', () => {
    expect(settingsHash(DEFAULT_TOURS)).toMatch(/^[0-9a-f]{8}$/);
    expect(settingsHash(JSON.parse(JSON.stringify(DEFAULT_TOURS)))).toBe(settingsHash(DEFAULT_TOURS));
    expect(settingsHash({ ...DEFAULT_TOURS, snowCm: 100 })).not.toBe(settingsHash(DEFAULT_TOURS));
  });
});
