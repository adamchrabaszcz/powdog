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

  it('keeps the decisions: 6 km, 30/35/40°, a one-cell closing, beside within 25 m for 50 m, car parks within 400 m', () => {
    expect(DEFAULT_TOURS.areaKm).toBe(6);
    expect(DEFAULT_TOURS.steep).toEqual({ classesDeg: [30, 35, 40], closingCells: 1, smoothPasses: 3 });
    expect(DEFAULT_TOURS.beside).toEqual({ withinM: 25, minM: 50 });
    expect(DEFAULT_TOURS.bases.mergeM).toBe(400);
    expect(DEFAULT_TOURS.loops.maxParkElevM).toBe(1100);
  });
});

describe('settingsHash', () => {
  it('is the same for the same settings and changes with any of them', () => {
    expect(settingsHash(DEFAULT_TOURS)).toMatch(/^[0-9a-f]{8}$/);
    expect(settingsHash(JSON.parse(JSON.stringify(DEFAULT_TOURS)))).toBe(settingsHash(DEFAULT_TOURS));
    expect(settingsHash({ ...DEFAULT_TOURS, snowCm: 100 })).not.toBe(settingsHash(DEFAULT_TOURS));
  });
});
