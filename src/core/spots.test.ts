import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import catalogueJson from '../../config/spots.json' with { type: 'json' };
import schema from '../../config/spots.schema.json' with { type: 'json' };
import { COUNTRIES, DOG_RULES, EXPOSURES, GROUNDS, SPOT_FIELDS, type Catalogue, type Spot, catalogueProblems } from './spots.ts';

const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
const catalogue = catalogueJson as Catalogue;
const spot = (over: Partial<Spot> = {}): Spot => ({ ...(JSON.parse(JSON.stringify(catalogue.spots[0])) as Spot), ...over });

// Made-up spots of every kind a spot request can add (#325): the catalogue's rule tests run over them too, so a
// test that pins today's spots instead of a rule fails here, not when the owner accepts a new spot (#305, #317).
const MADE_UP: Spot[] = [
  // A lift resort with LiftRadar, its point and sizes still to verify, as a request's accept adds it.
  { id: 'made-up-cz-lift', name: 'Made-up Lift', country: 'CZ', range: 'Krkonoše', lat: 50.70, lon: 15.70, topElevationM: 1300, baseElevationM: 620, lifts: true, pisteKm: 12, liftCount: 9, liftradar: 'cz/made-up-lift', avalanche: { feed: 'CZ', region: 'CZ-04' }, dogs: 'leash', ground: 'mixed', exposure: ['S', 'SW'], webcams: [], verify: ['lat', 'lon', 'baseElevationM', 'exposure', 'ground', 'webcams', 'pisteKm', 'liftCount'] },
  // A lift resort with named top lifts, a Bavarian region, its piste length and exposure set by the owner (/spot set).
  { id: 'made-up-de-lift', name: 'Made-up Bahn', country: 'DE', range: 'Allgäuer Alpen', lat: 47.40, lon: 10.28, topElevationM: 2000, baseElevationM: 900, lifts: true, pisteKm: 20, liftCount: 6, liftradar: 'de/made-up-bahn', topLifts: ['Made-up Gipfelbahn'], avalanche: { feed: 'DE-BY', region: 'DE-BY-11' }, dogs: 'allowed', ground: 'grassy', exposure: ['N', 'E'], webcams: [], verify: ['webcams'] },
  // A touring spot with dogs and a base point, a South Tyrol region, nothing left to verify.
  { id: 'made-up-it-tour', name: 'Made-up Tour', country: 'IT', range: 'Dolomiti', lat: 46.60, lon: 11.90, topElevationM: 2500, baseElevationM: 1600, lifts: false, avalanche: { feed: 'IT-32-BZ', region: 'IT-32-BZ-18-02' }, dogs: 'allowed', ground: 'rocky', exposure: ['NW'], webcams: [], basePoint: { lat: 46.58, lon: 11.88 } },
  // A touring spot banning dogs, a Swiss region.
  { id: 'made-up-ch-tour', name: 'Made-up Pass', country: 'CH', range: 'Glarner Alpen', lat: 46.90, lon: 9.00, topElevationM: 2300, baseElevationM: 1200, lifts: false, avalanche: { feed: 'CH', region: 'CH-4213' }, dogs: 'banned', ground: 'rocky', exposure: ['flat'], webcams: [], verify: ['exposure'] },
];
const grown: Catalogue = { ...catalogue, spots: [...catalogue.spots, ...MADE_UP] };

describe('config/spots.json', () => {
  it('matches the schema', () => {
    const ok = validate(catalogue);
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it('is consistent: unique ids, base below top, regions inside their feeds', () => {
    expect(catalogueProblems(catalogue)).toEqual([]);
  });

  it('keeps its rules with made-up spots of every kind added, so a new spot fails no rule test by being new (#325)', () => {
    const ok = validate(grown);
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
    expect(catalogueProblems(grown)).toEqual([]);
    expect(new Set(MADE_UP.map((s) => s.id)).size).toBe(MADE_UP.length);
    for (const s of MADE_UP) expect(catalogue.spots.map((x) => x.id), s.id).not.toContain(s.id);
  });

  it('marks spots without a bulletin as null, never as a guessed region', () => {
    const noBulletin = catalogue.spots.filter((s) => s.avalanche === null).map((s) => s.id);
    // ADR 0004: Śnieżnik and the Beskids have no bulletin. The Czech one covers Krkonoše and Jeseníky
    // only, not Orlické hory.
    expect(noBulletin).toEqual(expect.arrayContaining(['destne', 'czarna-gora', 'snieznik', 'pilsko', 'rysianka', 'romanka', 'skrzyczne']));
  });

  it('has Rysianka and Romanka, the touring hills by Pilsko, with no lifts and a forest descent (#251)', () => {
    const pick = (id: string) => {
      const s = catalogue.spots.find((x) => x.id === id)!;
      return { range: s.range, lifts: s.lifts, avalanche: s.avalanche, dogs: s.dogs, ground: s.ground, top: s.topElevationM };
    };
    // Mostly forest on the way down (the owner's tour): mixed ground, so it needs more snow than a meadow.
    expect(pick('rysianka')).toEqual({ range: 'Beskid Żywiecki', lifts: false, avalanche: null, dogs: 'allowed', ground: 'mixed', top: 1290 });
    // The Romanka nature reserve on its top forbids dogs.
    expect(pick('romanka')).toEqual({ range: 'Beskid Żywiecki', lifts: false, avalanche: null, dogs: 'banned', ground: 'mixed', top: 1366 });
    // Not ridden to check yet: the start and the sides stay to verify.
    for (const id of ['rysianka', 'romanka']) expect(catalogue.spots.find((s) => s.id === id)!.verify, id).toEqual(expect.arrayContaining(['baseElevationM', 'exposure']));
  });

  it('gives the Alpine spots their exact micro-region (#31)', () => {
    // Placed on the EAWS region map (regions.avalanches.org); each reads only the bulletin naming it.
    const avalanche = (id: string) => catalogue.spots.find((s) => s.id === id)!.avalanche;
    expect(avalanche('kitzsteinhorn')).toEqual({ feed: 'AT-05', region: 'AT-05-10' });
    expect(avalanche('stubai-glacier')).toEqual({ feed: 'AT-07', region: 'AT-07-22' });
    expect(avalanche('hintertux')).toEqual({ feed: 'AT-07', region: 'AT-07-23-02' });
  });

  it('reads the Polish Tatras from PL-12-02, since PL-12 was split on 19 Nov 2026 (#286)', () => {
    // The EAWS region map ended PL-12 on 2026-11-19; the bulletins name PL-12-01 and PL-12-02, and a spot
    // reads only the bulletin naming its exact region (#31). Both points lie in PL-12-02.
    for (const id of ['kasprowy-wierch', 'hala-gasienicowa']) {
      expect(catalogue.spots.find((s) => s.id === id)!.avalanche, id).toEqual({ feed: 'PL-12', region: 'PL-12-02' });
    }
  });

  it('reads the Polish Karkonosze from their own bulletin, never the Czech one across the ridge (#30)', () => {
    // GOPR Karkonosze's bulletin is in the EAWS feed as PL-01 (the PL file): no scraping.
    for (const id of ['szrenica', 'sniezka-lomniczka']) {
      expect(catalogue.spots.find((s) => s.id === id)!.avalanche).toEqual({ feed: 'PL', region: 'PL-01' });
    }
  });

  it('gives every spot with lifts its resort’s size, and none without lifts (#132)', () => {
    // The size may be verified: the owner's /spot set takes it out of verify (#303, #325).
    for (const s of grown.spots) {
      if (s.lifts) {
        expect(s.pisteKm, s.id).toBeGreaterThan(0);
      } else {
        expect([s.pisteKm, s.liftCount], s.id).toEqual([undefined, undefined]);
      }
    }
  });

  it('reads what’s open at every resort LiftRadar has, and names the top lifts where the heights don’t say (#252)', () => {
    // These resorts at least, by their LiftRadar ids; a new spot may add its own (#325).
    const mapped = Object.fromEntries(catalogue.spots.flatMap((s) => (s.liftradar ? [[s.id, s.liftradar]] : [])));
    expect(mapped).toMatchObject({
      szrenica: 'pl/szklarska-poreba-szrenica',
      'spindleruv-mlyn': 'cz/spindleruv-mlyn',
      'pec-pod-snezkou': 'cz/pec-pod-snezkou',
      destne: 'cz/destne-v-orlickych-horach',
      'cervenohorske-sedlo': 'cz/cervenohorske-sedlo',
      ramzova: 'cz/ramzova',
      'czarna-gora': 'pl/czarna-gora',
      pilsko: 'pl/pilsko',
      skrzyczne: 'pl/szczyrk-mountain-resort',
      'kasprowy-wierch': 'pl/kasprowy-wierch',
      'jasna-chopok': 'sk/jasna',
      kitzsteinhorn: 'at/kitzsteinhorn',
      'stubai-glacier': 'at/stubaier-gletscher',
      hintertux: 'at/hintertux',
    });
    // Szczyrk Mountain Resort's lifts have no heights: the three reaching Skrzyczne's top, by LiftRadar's names.
    expect(Object.fromEntries(catalogue.spots.flatMap((s) => (s.topLifts ? [[s.id, s.topLifts]] : [])))).toMatchObject({
      skrzyczne: ['COS Jaworzyna - Skrzyczne', 'COS DOLINY - Skrzyczne', 'Hala Skrzyczeńska - Małe Skrzyczne'],
    });
    // The id's shape is the schema's, checked on the made-up spots too; its country folder is LiftRadar's own, which
    // for a border resort may be the neighbour's, so nothing ties it to the spot's country (#325).
  });
});

describe('lifts the owner confirmed (#374)', () => {
  it('gives Praděd its Ovčárna lifts, so its tours keep their lift loops and lift mode scores it', () => {
    const praded = catalogue.spots.find((s) => s.id === 'praded')!;
    expect(praded.lifts).toBe(true);
  });

  it('names the Praděd summit as an extra top: with lifts its tours start at Petrovy kameny, and the summit tours stay', () => {
    const praded = catalogue.spots.find((s) => s.id === 'praded')!;
    expect(praded.tourTops?.map((p) => p.name)).toEqual(['Praděd']);
  });
});

describe('exposures the owner confirmed (#92)', () => {
  // Checked on 1 Dec 2026 against the ski runs and the owner's own tours; a new spot starts in verify again.
  const confirmed: Record<string, string[]> = {
    szrenica: ['N'], 'sniezka-lomniczka': ['N'], 'spindleruv-mlyn': ['N', 'SE'], 'pec-pod-snezkou': ['N'], praded: ['NE', 'S'],
    'cervenohorske-sedlo': ['N'], ramzova: ['N'], 'czarna-gora': ['NE'], snieznik: ['N'], pilsko: ['NE'], skrzyczne: ['N', 'W'],
    'kasprowy-wierch': ['N'], 'hala-gasienicowa': ['N'], 'jasna-chopok': ['N', 'S'], krippenstein: ['NE', 'S'], kitzsteinhorn: ['E'],
    'stubai-glacier': ['NE'], hintertux: ['N'],
  };

  it('keeps the confirmed sides, no longer marked to verify', () => {
    for (const [id, exposure] of Object.entries(confirmed)) {
      const s = catalogue.spots.find((x) => x.id === id)!;
      expect(s.exposure, id).toEqual(exposure);
      expect(s.verify ?? [], id).not.toContain('exposure');
    }
  });
});

describe('one source of truth: the TypeScript lists match the schema', () => {
  const spotSchema = schema.$defs.spot;
  it('has the same fields', () => {
    expect([...SPOT_FIELDS].sort()).toEqual(Object.keys(spotSchema.properties).sort());
  });
  it('has the same countries', () => {
    expect([...COUNTRIES]).toEqual(spotSchema.properties.country.enum);
  });
  it('has the same dog rules', () => {
    expect([...DOG_RULES]).toEqual(spotSchema.properties.dogs.enum);
  });
  it('has the same kinds of ground (#41)', () => {
    expect([...GROUNDS]).toEqual(spotSchema.properties.ground.enum);
  });
  it('has the same exposures (#68)', () => {
    expect([...EXPOSURES]).toEqual(spotSchema.properties.exposure.items.enum);
  });
});

describe('the schema', () => {
  it('rejects a spot with a missing field', () => {
    const { topElevationM: _dropped, ...broken } = spot();
    expect(validate({ spots: [broken] })).toBe(false);
  });

  it('rejects an out-of-range elevation', () => {
    expect(validate({ spots: [spot({ topElevationM: 9000 })] })).toBe(false);
  });

  it('rejects an exposure that is empty, repeated or not a direction (#68)', () => {
    for (const exposure of [[], ['N', 'N'], ['north']]) expect(validate({ spots: [{ ...spot(), exposure }] })).toBe(false);
    expect(validate({ spots: [spot({ exposure: ['NE', 'S'] })] })).toBe(true);
  });

  it('flags flat combined with sides', () => {
    expect(catalogueProblems({ spots: [spot({ exposure: ['flat', 'S'] })] })).toEqual([`${spot().id}: exposure "flat" can't be combined with sides`]);
  });

  it('rejects an unknown dog rule', () => {
    expect(validate({ spots: [{ ...spot(), dogs: 'sometimes' }] })).toBe(false);
  });

  it('rejects an unknown kind of ground, and a spot without one (#41)', () => {
    expect(validate({ spots: [{ ...spot(), ground: 'sandy' }] })).toBe(false);
    const { ground: _dropped, ...noGround } = spot();
    expect(validate({ spots: [noGround] })).toBe(false);
  });

  it('takes a LiftRadar file as <country>/<id> and top lifts as names, nothing else (#252)', () => {
    expect(validate({ spots: [spot({ liftradar: 'pl/czarna-gora', topLifts: ['Luxtorpeda', 'Żmija'] })] })).toBe(true);
    for (const liftradar of ['czarna-gora', 'PL/czarna-gora', 'pl/czarna-gora.json', 'pl/czarna gora']) expect(validate({ spots: [spot({ liftradar })] }), liftradar).toBe(false);
    for (const topLifts of [[], ['Proca', 'Proca'], ['']]) expect(validate({ spots: [spot({ liftradar: 'pl/czarna-gora', topLifts })] })).toBe(false);
  });

  it('rejects webcam links that are not https', () => {
    expect(validate({ spots: [spot({ webcams: ['http://example.com/cam.jpg'] })] })).toBe(false);
  });

  it('rejects webcam links with spaces', () => {
    expect(validate({ spots: [spot({ webcams: ['https://example.com/my cam.jpg'] })] })).toBe(false);
  });

  it('takes the EAWS region files’ feeds and regions: Swiss, Bavarian, South Tyrol, Trentino (#287)', () => {
    // Real pairs from gitlab.com/eaws/eaws-regions at the commit spot-check.yml pins, each with a bulletin on 2026-12-23.
    const real = [
      { feed: 'CH', region: 'CH-4213' },
      { feed: 'DE-BY', region: 'DE-BY-11' },
      { feed: 'IT-32-BZ', region: 'IT-32-BZ-01-01' },
      { feed: 'IT-32-TN', region: 'IT-32-TN-03' },
      { feed: 'IT-25-SO-LI', region: 'IT-25-SO-LI' },
      { feed: 'ES-CT', region: 'ES-CT-PA' },
      { feed: 'GB', region: 'GB-SCT-2' },
      { feed: 'AT-07', region: 'AT-07-23-02' },
    ];
    for (const avalanche of real) {
      expect(validate({ spots: [spot({ avalanche })] }), avalanche.region).toBe(true);
      expect(catalogueProblems({ spots: [spot({ avalanche })] }), avalanche.region).toEqual([]);
    }
  });

  it('still refuses a malformed feed or region: lowercase, spaces, free text, long parts, too many parts (#287)', () => {
    const bad = [
      { feed: 'ch', region: 'CH-4213' },
      { feed: 'CH', region: 'ch-4213' },
      { feed: 'CH', region: 'CH 4213' },
      { feed: 'CH', region: 'CH-12345' },
      { feed: 'CH', region: 'CH' },
      { feed: 'CH', region: 'CH-' },
      { feed: 'C', region: 'C-1' },
      { feed: 'Switzerland', region: 'CH-4213' },
      { feed: 'IT-MeteoMont', region: 'IT-MeteoMont-01-1' },
      { feed: 'IT-32-BZ-01-01', region: 'IT-32-BZ-01-01' },
      { feed: 'IT', region: 'IT-32-BZ-01-01-01' },
      { feed: 'CH', region: 'CH-4213; see the bulletin' },
    ];
    for (const avalanche of bad) expect(validate({ spots: [spot({ avalanche })] }), `${avalanche.feed} ${avalanche.region}`).toBe(false);
  });
});

describe('catalogueProblems', () => {
  it('finds duplicate ids', () => {
    expect(catalogueProblems({ spots: [spot(), spot()] })).toContain(`${spot().id}: duplicate id`);
  });

  it('finds a base that is not below the top', () => {
    expect(catalogueProblems({ spots: [spot({ baseElevationM: 2000, topElevationM: 1500 })] })).toHaveLength(1);
  });

  it('finds a region outside its feed', () => {
    const problems = catalogueProblems({ spots: [spot({ avalanche: { feed: 'SK', region: 'CZ-04' } })] });
    expect(problems[0]).toMatch(/not in feed SK/);
  });

  it('takes a region in its feed only by whole parts: AT-07 is not in AT-0 (#287)', () => {
    expect(catalogueProblems({ spots: [spot({ avalanche: { feed: 'AT-0', region: 'AT-07' } })] })[0]).toMatch(/AT-07 is not in feed AT-0/);
    expect(catalogueProblems({ spots: [spot({ avalanche: { feed: 'DE-B', region: 'DE-BY-11' } })] })[0]).toMatch(/not in feed DE-B/);
  });

  it('finds verify entries that name no field', () => {
    expect(catalogueProblems({ spots: [spot({ verify: ['nonsense'] })] })).toHaveLength(1);
  });

  it('does not accept inherited names in verify', () => {
    expect(catalogueProblems({ spots: [spot({ verify: ['toString', 'constructor'] })] })).toHaveLength(2);
  });

  it('finds a LiftRadar resort on a spot without lifts, and top lifts without a resort (#252)', () => {
    const touring = catalogue.spots.find((s) => !s.lifts)!;
    expect(catalogueProblems({ spots: [{ ...touring, liftradar: 'pl/czarna-gora' }] })).toEqual([`${touring.id}: a LiftRadar resort but no lifts`]);
    const { liftradar: _dropped, ...noResort } = spot();
    expect(catalogueProblems({ spots: [{ ...noResort, topLifts: ['Szrenica II'] }] })).toEqual([`${spot().id}: top lifts without a LiftRadar resort`]);
  });

  it('finds a base point farther than 20 km from its spot: the next range, not its valley (#236)', () => {
    const near = spot();
    expect(catalogueProblems({ spots: [spot({ basePoint: { lat: near.lat + 0.05, lon: near.lon } })] })).toEqual([]);
    expect(catalogueProblems({ spots: [spot({ basePoint: { lat: near.lat + 0.3, lon: near.lon } })] })[0]).toMatch(/base point is 3\d\.\d km away$/);
  });

  it('finds a tour top outside the spot’s tours area, and none inside it (#372)', () => {
    const tour = MADE_UP.find((s) => s.id === 'made-up-it-tour')!;
    const inside = { name: 'Made-up Top', lat: tour.lat + 0.03, lon: tour.lon - 0.05 };
    const outside = { name: 'Made-up Far Top', lat: tour.lat, lon: tour.lon + 0.2 };
    expect(catalogueProblems({ spots: [{ ...tour, tourTops: [inside] }] })).toEqual([]);
    expect(catalogueProblems({ spots: [{ ...tour, tourTops: [inside, outside] }] })).toEqual([`${tour.id}: tour top Made-up Far Top is outside its tours area`]);
  });
});
