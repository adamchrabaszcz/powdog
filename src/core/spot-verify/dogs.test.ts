import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import catalogueJson from '../../../config/spots.json' with { type: 'json' };
import dogRulesJson from '../../../config/dog-rules.json' with { type: 'json' };
import schema from '../../../config/dog-rules.schema.json' with { type: 'json' };
import { DOG_RULES, type Catalogue, type Spot } from '../spots.ts';
import { AREA_DOG_RULES, type DogRules, seedDogRules, strictest, verifyDogs } from './dogs.ts';

const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
const park = { ref: 'relation/1', name: 'Example National Park' };
const reserve = { ref: 'relation/2', name: 'Example Reserve' };
const rules: DogRules = {
  rules: [
    { osm: 'relation/1', name: 'Example National Park', dogs: 'leash', source: 'the park’s rules' },
    { osm: 'relation/2', name: 'Example Reserve', dogs: 'banned', source: 'the reserve’s rules' },
  ],
};

describe('config/dog-rules.json (#273)', () => {
  it('matches its schema', () => {
    const ok = validate(dogRulesJson);
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it('is seeded only from areas whose catalogue spots agree: none for Żywiecki Park Krajobrazowy (Rysianka allowed, Romanka banned)', () => {
    const rules = (dogRulesJson as DogRules).rules;
    expect(rules.map((r) => r.osm)).not.toContain('relation/13441207');
    for (const r of rules) expect(r.source, r.osm).toMatch(/^the catalogue's owner-checked value \(config\/spots\.json [a-z0-9-]+(, [a-z0-9-]+)*\)$/);
    expect(new Set(rules.map((r) => r.osm)).size).toBe(rules.length);
  });

  it('rejects a rule that is unknown, or an OSM object that isn’t one', () => {
    const rule = { osm: 'relation/1', name: 'x', dogs: 'leash', source: 'x' };
    expect(validate({ rules: [rule] })).toBe(true);
    expect(validate({ rules: [{ ...rule, dogs: 'unknown' }] })).toBe(false);
    for (const osm of ['13441207', 'node/1', 'relation/x']) expect(validate({ rules: [{ ...rule, osm }] }), osm).toBe(false);
  });

  it('has the same rules as the code, the catalogue’s without unknown', () => {
    expect([...AREA_DOG_RULES].sort()).toEqual(schema.$defs.rule.properties.dogs.enum.sort());
    expect(DOG_RULES.filter((r) => r !== 'unknown').sort()).toEqual([...AREA_DOG_RULES].sort());
  });
});

describe('verifyDogs (#273)', () => {
  it('takes the area’s rule, the strictest where several apply', () => {
    expect(verifyDogs([park], rules)).toMatchObject({ field: 'dogs', sourced: true, value: 'leash', source: 'https://www.openstreetmap.org/relation/1' });
    expect(verifyDogs([park, reserve], rules)).toMatchObject({ value: 'banned', source: 'https://www.openstreetmap.org/relation/2' });
    expect(strictest(['allowed', 'leash'])).toBe('leash');
    expect(strictest([])).toBeNull();
  });

  it('is unknown, and sourced, where no rule is known (the owner’s decision)', () => {
    expect(verifyDogs([{ ref: 'relation/3', name: 'Other Park' }], rules)).toMatchObject({ sourced: true, value: 'unknown', source: 'no dog rule known for this place' });
    expect(verifyDogs([], rules)).toMatchObject({ sourced: true, value: 'unknown' });
  });
});

describe('seedDogRules (#273)', () => {
  const spot = (id: string, dogs: Spot['dogs']) => ({ ...(catalogueJson as Catalogue).spots[0]!, id, dogs });
  const catalogue: Catalogue = { spots: [spot('a', 'leash'), spot('b', 'leash'), spot('c', 'unknown'), spot('d', 'allowed'), spot('e', 'banned')] };

  it('seeds an area only where every spot in it with a known rule agrees, naming them', () => {
    const { rules: seeded, disputed } = seedDogRules(catalogue, [
      { id: 'a', areas: [park] },
      { id: 'b', areas: [park] },
      { id: 'c', areas: [park] },
      { id: 'd', areas: [reserve] },
      { id: 'e', areas: [reserve] },
    ]);
    expect(seeded).toEqual([{ osm: 'relation/1', name: 'Example National Park', dogs: 'leash', source: "the catalogue's owner-checked value (config/spots.json a, b)" }]);
    // Like Żywiecki Park Krajobrazowy: Rysianka allowed, Romanka banned, so no rule.
    expect(disputed).toEqual([{ osm: 'relation/2', name: 'Example Reserve', spots: ['d allowed', 'e banned'] }]);
  });
});
