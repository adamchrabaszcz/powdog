import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import schema from '../../config/spots.schema.json' with { type: 'json' };
import wordsJson from '../../config/spot-set-words.json' with { type: 'json' };
import wordsSchema from '../../config/spot-set-words.schema.json' with { type: 'json' };
import { DEFAULT_SPOT_SET, applySet, parseSet, setTableRows, skippedNote, understood, withEntry } from './spot-set.ts';
import { ENTRY_MARKER, SOURCES_END, SOURCES_START, applyFindings, entryBlock, entryFromComment, iconD2Marker, sourceTable } from './spot-verify.ts';
import { checkLinks } from './spot-verify/check-links.ts';
import { sourced, unsourced } from './spot-verify/finding.ts';
import { EXPOSURES, type Spot } from './spots.ts';

// A made-up touring hill, as the verifiers left it.
const entry: Spot = {
  id: 'example-peak',
  name: 'Example Peak',
  country: 'PL',
  range: 'Example Range',
  lat: 49.5,
  lon: 20.1,
  topElevationM: 1300,
  baseElevationM: 800,
  lifts: false,
  avalanche: null,
  dogs: 'unknown',
  ground: 'grassy',
  exposure: ['N'],
  webcams: [],
  verify: ['baseElevationM', 'ground', 'exposure'],
};

/** The values understood, or the errors, of one `/spot set` body. */
const set = (body: string) => parseSet(body);
const value = (body: string) => {
  const p = set(body);
  expect(p.errors, body).toEqual([]);
  return Object.fromEntries(p.values.map((v) => [v.field, v.value]));
};

describe('the /spot set words (#303)', () => {
  it('match their schema', () => {
    const validate = new Ajv2020({ allErrors: true, strict: false }).compile(wordsSchema);
    expect(validate(wordsJson), JSON.stringify(validate.errors)).toBe(true);
  });

  it('name only fields of the spot schema, never id or verify, and give every settable field an example', () => {
    const fields = Object.keys(schema.$defs.spot.properties);
    for (const target of Object.values(wordsJson.fields)) expect(fields).toContain(target);
    expect(Object.values(wordsJson.fields)).not.toContain('id');
    expect(Object.values(wordsJson.fields)).not.toContain('verify');
    expect(Object.keys(wordsJson.examples).sort()).toEqual(fields.filter((f) => !(f in DEFAULT_SPOT_SET.never)).sort());
    for (const field of Object.keys(wordsJson.values)) expect(fields).toContain(field);
  });

  it('give every side, flat too, and every example reads as the value it shows', () => {
    expect([...new Set(Object.values(wordsJson.sides))].sort()).toEqual([...EXPOSURES].sort());
    for (const [field, text] of Object.entries(wordsJson.examples)) expect(set(`/spot set ${field}=${text}`).errors, field).toEqual([]);
  });
});

describe('parseSet (#303)', () => {
  it('reads key=value pairs, a value running to the next key, and quoted values', () => {
    expect(value('/spot set ground=mixed exposure=N,W baseElevationM=900')).toEqual({ ground: 'mixed', exposure: ['N', 'W'], baseElevationM: 900 });
    expect(value('/spot set exposure=north west ground=mixed')).toEqual({ exposure: ['N', 'W'], ground: 'mixed' });
    expect(value('/spot set name="Hala Długa" ground=mixed')).toEqual({ name: 'Hala Długa', ground: 'mixed' });
    expect(value('/spot set name=Hala Długa ground = mixed')).toEqual({ name: 'Hala Długa', ground: 'mixed' });
    expect(value('/spot set webcams="https://example.com/cam?id=1"')).toEqual({ webcams: ['https://example.com/cam?id=1'] });
    // A new line is a space, in any case of `/spot set`.
    expect(value('/Spot Set\nground=mixed\ndogs=leash')).toEqual({ ground: 'mixed', dogs: 'leash' });
  });

  it('takes the field’s other names in any case, a name of several words too', () => {
    expect(value('/spot set Base=900 TOP=1300 piste km=12 lift count=4 region=PL-12/PL-12-02')).toEqual({
      baseElevationM: 900,
      topElevationM: 1300,
      pisteKm: 12,
      liftCount: 4,
      avalanche: { feed: 'PL-12', region: 'PL-12-02' },
    });
    expect(value('/spot set baseelevationm=900 GROUND=mixed')).toEqual({ baseElevationM: 900, ground: 'mixed' });
  });

  it('reads numbers with units and spaces, and a decimal comma', () => {
    expect(value('/spot set base=900m')).toEqual({ baseElevationM: 900 });
    expect(value('/spot set base=900 m n.p.m.')).toEqual({ baseElevationM: 900 });
    expect(value('/spot set top=1300 m a.s.l.')).toEqual({ topElevationM: 1300 });
    expect(value('/spot set pisteKm=12,5 km')).toEqual({ pisteKm: 12.5 });
  });

  it('never moves the point: lat and lon, by any name, point to a check (#303 review)', () => {
    expect(set('/spot set latitude=49,55 LON=20.12').errors).toEqual([
      "`lat` can't be set: a new point needs every field sourced there again: `/spot <lat, lon>` checks the request at it",
      "`lon` can't be set: a new point needs every field sourced there again: `/spot <lat, lon>` checks the request at it",
    ]);
    expect(set('/spot set lat=49.55').values).toEqual([]);
  });

  it('refuses a number with another unit, a fraction for a whole number, and one outside the schema’s range', () => {
    expect(set('/spot set base=900 ft').errors).toEqual([expect.stringMatching(/^baseElevationM: `900 ft` isn't a number \(in m, .*\); e\.g\. `baseElevationM=900`$/)]);
    expect(set('/spot set liftCount=4.5').errors).toEqual(['liftCount: `4.5` isn’t a whole number; e.g. `liftCount=6`']);
    expect(set('/spot set top=5000').errors).toEqual(['topElevationM: `5000` isn\'t between 300 and 4810; e.g. `topElevationM=1300`']);
    expect(set('/spot set pisteKm=0').errors).toEqual(['pisteKm: `0` isn\'t over 0 and at most 1000; e.g. `pisteKm=12.5`']);
  });

  it('reads sides in English and Polish, split on commas, spaces, slashes, "and" and "i"', () => {
    expect(value('/spot set exposure=north-east, south/W and NW')).toEqual({ exposure: ['NE', 'S', 'W', 'NW'] });
    expect(value('/spot set exposure=północ i północny-wschód')).toEqual({ exposure: ['N', 'NE'] });
    expect(value('/spot set exposure=zachód')).toEqual({ exposure: ['W'] });
    expect(value('/spot set exposure=płasko')).toEqual({ exposure: ['flat'] });
    expect(value('/spot set exposure=["N","E"]')).toEqual({ exposure: ['N', 'E'] });
    // The same side twice is the side once.
    expect(value('/spot set exposure=n,north')).toEqual({ exposure: ['N'] });
  });

  it('refuses flat with other sides, and a side it doesn’t know', () => {
    expect(set('/spot set exposure=flat,N').errors).toEqual(['exposure: `flat,N` has flat with other sides: flat stands alone; e.g. `exposure=N,NE`']);
    expect(set('/spot set exposure=N,up').errors).toEqual(['exposure: `N,up` has `up`, which isn\'t one of N, NE, E, SE, S, SW, W, NW, flat; e.g. `exposure=N,NE`']);
  });

  it('reads other words for a value, English and Polish, in any case', () => {
    expect(value('/spot set ground=Mixed')).toEqual({ ground: 'mixed' });
    expect(value('/spot set ground=meadow')).toEqual({ ground: 'grassy' });
    expect(value('/spot set ground=łąka')).toEqual({ ground: 'grassy' });
    expect(value('/spot set ground=Scree')).toEqual({ ground: 'rocky' });
    expect(value('/spot set ground=dwarf pine')).toEqual({ ground: 'mixed' });
    expect(value('/spot set ground=kosówka')).toEqual({ ground: 'mixed' });
    expect(value('/spot set ground=ice')).toEqual({ ground: 'glacier' });
    expect(value('/spot set dogs=on leash')).toEqual({ dogs: 'leash' });
    expect(value('/spot set dogs=smycz')).toEqual({ dogs: 'leash' });
    expect(value('/spot set dogs=zakaz')).toEqual({ dogs: 'banned' });
    expect(value('/spot set dogs=no dogs')).toEqual({ dogs: 'banned' });
    expect(value('/spot set dogs=wolno')).toEqual({ dogs: 'allowed' });
    expect(value('/spot set dogs=?')).toEqual({ dogs: 'unknown' });
    expect(value("/spot set dogs=don't know")).toEqual({ dogs: 'unknown' });
    expect(value('/spot set country=sk')).toEqual({ country: 'SK' });
  });

  it('refuses a value it can’t tell, naming the allowed ones with an example', () => {
    expect(set('/spot set ground=forest').errors).toEqual(["ground: `forest` isn't one of grassy, mixed, rocky, glacier; e.g. `ground=mixed`"]);
    expect(set('/spot set dogs=sometimes').errors).toEqual(["dogs: `sometimes` isn't one of allowed, leash, banned, unknown; e.g. `dogs=leash`"]);
    expect(set('/spot set country=UK').errors).toEqual(["country: `UK` isn't one of PL, CZ, SK, AT, CH, IT, FR, DE; e.g. `country=PL`"]);
  });

  it('reads yes and no in English and Polish', () => {
    for (const yes of ['yes', 'Tak', 'TRUE']) expect(value(`/spot set lifts=${yes}`)).toEqual({ lifts: true });
    for (const no of ['no', 'nie', 'false']) expect(value(`/spot set lifts=${no}`)).toEqual({ lifts: false });
    expect(set('/spot set lifts=maybe').errors).toEqual(["lifts: `maybe` isn't yes or no (yes, tak, true / no, nie, false); e.g. `lifts=yes`"]);
  });

  it('reads null: avalanche’s own, an optional field left out, a required one refused', () => {
    const p = set('/spot set avalanche=null pisteKm=NULL');
    expect(p.errors).toEqual([]);
    expect(p.values).toEqual([
      { field: 'avalanche', value: null, raw: 'null' },
      { field: 'pisteKm', value: undefined, raw: 'NULL' },
    ]);
    expect(set('/spot set ground=null').errors).toEqual(["ground: `null` can't be null: every spot has one; e.g. `ground=mixed`"]);
    // Quoted, it's the word.
    expect(value('/spot set name="null"')).toEqual({ name: 'null' });
  });

  it('reads avalanche as FEED/REGION in any case, by the schema’s patterns', () => {
    expect(value('/spot set avalanche=pl-12 / pl-12-02')).toEqual({ avalanche: { feed: 'PL-12', region: 'PL-12-02' } });
    expect(value('/spot set avalanche=AT-07/AT-07-23-02')).toEqual({ avalanche: { feed: 'AT-07', region: 'AT-07-23-02' } });
    expect(set('/spot set avalanche=PL-12').errors).toEqual(["avalanche: `PL-12` isn't feed/region; e.g. `avalanche=PL-12/PL-12-02`"]);
    expect(set('/spot set avalanche=Tatry/PL-12-02').errors).toEqual([expect.stringMatching(/^avalanche: `Tatry\/PL-12-02` has feed `Tatry`, which doesn't match /)]);
  });

  it('reads a base point and string lists', () => {
    expect(value('/spot set basePoint=49.6, 20.2')).toEqual({ basePoint: { lat: 49.6, lon: 20.2 } });
    expect(value('/spot set topLifts="Top Chair, Summit T-bar"')).toEqual({ topLifts: ['Top Chair', 'Summit T-bar'] });
    expect(value('/spot set webcams=[]')).toEqual({ webcams: [] });
    expect(value('/spot set liftradar=PL/Example-Resort')).toEqual({ liftradar: 'pl/example-resort' });
    expect(set('/spot set webcams=http://example.com/cam').errors).toEqual([expect.stringMatching(/^webcams: `http:\/\/example\.com\/cam` has `http:\/\/example\.com\/cam`, which doesn't match/)]);
  });

  it('never sets id or verify, and refuses a field that isn’t one, naming the fields', () => {
    expect(set('/spot set id=other').errors).toEqual(["`id` can't be set: it’s the spot’s key for good"]);
    expect(set('/spot set verify=[]').errors).toEqual(["`verify` can't be set: a field set leaves it by itself"]);
    expect(set('/spot set tourTops=[]').errors).toEqual(["`tourTops` can't be set: edited in config/spots.json by hand (#372)"]);
    const [unknown] = set('/spot set colour=blue').errors;
    expect(unknown).toMatch(/^`colour` isn't a field: name, country, range, topElevationM, baseElevationM, lifts, pisteKm, liftCount, liftradar, topLifts, avalanche, dogs, ground, exposure, webcams, basePoint \(/);
    expect(unknown).not.toMatch(/\bid\b|verify/);
  });

  it('refuses text it can’t place, an empty value, an open quote and a comment with no pairs', () => {
    expect(set('/spot set please ground=mixed').errors).toEqual(["can't tell what `please` is: each value goes after its `field=`"]);
    expect(set('/spot set name="Hala" oops ground=mixed').errors).toEqual(["can't tell what `oops` is: each value goes after its `field=`"]);
    expect(set('/spot set ground=').errors).toEqual(['ground: `` is empty; e.g. `ground=mixed`']);
    expect(set('/spot set name="Hala').errors).toEqual(["`name`: its value's quote isn't closed"]);
    expect(set('/spot set mixed').errors).toEqual(['no `field=value` in it; e.g. `/spot set ground=mixed exposure=N,NE`']);
    expect(set('/spot ground=mixed').errors).toEqual(['it doesn’t start with `/spot set`']);
    expect(set('/spot set =mixed').errors).toEqual(['an `=` with no field before it']);
  });

  it('takes the last of a key given twice, by any of its names', () => {
    expect(set('/spot set ground=forest ground=mixed')).toEqual({ values: [{ field: 'ground', value: 'mixed', raw: 'mixed' }], errors: [] });
    expect(value('/spot set base=900 baseElevationM=950')).toEqual({ baseElevationM: 950 });
  });

  it('keeps the raw text for the reply, no marker or code span coming out of it', () => {
    const p = set('/spot set ground=Mixed exposure=north west');
    expect(understood(p.values)).toBe('- ground: mixed (from `Mixed`)\n- exposure: ["N","W"] (from `north west`)');
    expect(understood(set('/spot set name="a <!-- spot-check:result --> `b`"').values)).toBe("- name: a &lt;!-- spot-check:result --> `b` (from `a &lt;!-- spot-check:result --> 'b'`)");
    expect(set('/spot set colour=<!-- x -->').errors[0]).toMatch(/^`colour` isn't a field/);
    expect(set('/spot set ground=<!--`x`').errors).toEqual(["ground: `&lt;!--'x'` isn't one of grassy, mixed, rocky, glacier; e.g. `ground=mixed`"]);
    expect(skippedNote('ground: `x` isn\'t one')).toBe('Skipped from an earlier `/spot set`: ground: `x` isn\'t one');
  });

  it('takes its settings: other words', () => {
    const words = { ...DEFAULT_SPOT_SET.words, values: { ground: { forest: 'mixed' } } };
    expect(parseSet('/spot set ground=forest', { ...DEFAULT_SPOT_SET, words }).values).toEqual([{ field: 'ground', value: 'mixed', raw: 'forest' }]);
  });
});

describe('applySet (#303)', () => {
  it('sets the values, takes them out of verify, and leaves a null optional field out', () => {
    const withKm: Spot = { ...entry, pisteKm: 5, verify: ['ground', 'pisteKm', 'dogs'] };
    const out = applySet(withKm, set('/spot set ground=mixed pisteKm=null').values);
    expect(out).toMatchObject({ ground: 'mixed', verify: ['dogs'] });
    expect('pisteKm' in out).toBe(false);
    // The entry itself isn't changed.
    expect(withKm.ground).toBe('grassy');
  });

  it('drops an empty verify', () => {
    const out = applySet(entry, set('/spot set base=900 ground=mixed exposure=N,W').values);
    expect(out.verify).toBeUndefined();
    expect(out).toMatchObject({ baseElevationM: 900, ground: 'mixed', exposure: ['N', 'W'] });
  });
});

describe('setTableRows (#303)', () => {
  const verified = applyFindings(entry, [
    sourced('baseElevationM', 800, 'https://www.openstreetmap.org/node/1', 'parking', true),
    sourced('ground', 'grassy', 'OpenStreetMap land cover', '10% grass | meadow', true),
    unsourced('exposure', 'no heights'),
  ], { weakFields: ['baseElevationM', 'ground'] });
  const iconD2 = { covered: null, source: 'https://api.open-meteo.com/v1/forecast?x', note: 'unknown' };
  const markdown = `${entryBlock(verified.entry)}\n\n${sourceTable(verified, iconD2)}\n`;
  const rowOf = (text: string, field: string) => text.split('\n').find((l) => l.startsWith(`| ${field} |`));

  it('sets a field’s row: the value as JSON, the owner as its source, its check links kept', () => {
    const values = set('/spot set ground=Mixed').values;
    const before = rowOf(markdown, 'ground')!;
    const r = setTableRows(markdown, values, applySet(verified.entry, values));
    expect('markdown' in r).toBe(true);
    const out = (r as { markdown: string }).markdown;
    const after = rowOf(out, 'ground')!;
    expect(after.startsWith('| ground | "mixed" | owner (/spot set) | ')).toBe(true);
    expect(after.split(' | ').at(-1)).toBe(before.split(' | ').at(-1));
    expect(after).toContain('[OSM map](https://www.openstreetmap.org/?mlat=49.5&mlon=20.1#map=15/49.5/20.1)');
    // The other rows, and every marker, as they were.
    expect(rowOf(out, 'baseElevationM')).toBe(rowOf(markdown, 'baseElevationM'));
    for (const marker of [SOURCES_START, SOURCES_END, iconD2Marker(null), ENTRY_MARKER]) expect(out.split(marker).length, marker).toBe(markdown.split(marker).length);
    expect(out.replace(after, before)).toBe(markdown);
  });

  it('adds a row for a field with no row before ICON-D2’s, with the field’s check links when code verifies it', () => {
    const values = set('/spot set dogs=leash name="Hala | Długa"').values;
    const next = applySet(verified.entry, values);
    const out = (setTableRows(markdown, values, next) as { markdown: string }).markdown;
    const lines = out.split('\n');
    const icon = lines.findIndex((l) => l.startsWith('| ICON-D2 (config/models.json) |'));
    expect(lines[icon - 2]).toBe(`| dogs | "leash" | owner (/spot set) | ${checkLinks('dogs', next).map((l) => `[${l.label}](${l.url})`).join(' · ')} |`);
    expect(lines[icon - 1]).toBe('| name | "Hala \\| Długa" | owner (/spot set) |  |');
    expect(lines.indexOf(SOURCES_START)).toBeLessThan(icon);
  });

  it('finds a row by its first cell exactly, and says so when there’s no table', () => {
    // `base` is no row's first cell: baseElevationM's row is set by its field.
    const values = set('/spot set base=900').values;
    const out = (setTableRows(markdown, values, applySet(verified.entry, values)) as { markdown: string }).markdown;
    expect(rowOf(out, 'baseElevationM')!.startsWith('| baseElevationM | 900 | owner (/spot set) | ')).toBe(true);
    expect(out.split('\n').length).toBe(markdown.split('\n').length);
    expect(setTableRows('no table', values, entry)).toEqual({ error: 'the result has no source table (its markers are missing)' });
  });

  it('withEntry puts the new entry in the block after the last marker, the rest as it was', () => {
    const next = applySet(verified.entry, set('/spot set ground=mixed').values);
    const text = `model's &lt;!-- spot-verify:entry --> text\n${markdown}`;
    const out = (withEntry(text, next) as { markdown: string }).markdown;
    expect(entryFromComment(out)).toEqual({ entry: next, iconD2: null });
    expect(out).toBe(text.replace(entryBlock(verified.entry), entryBlock(next)));
    expect(withEntry('no entry', next)).toEqual({ error: 'there is no verified entry (its marker is missing)' });
  });

  it('writes a left-out field as (none)', () => {
    const values = set('/spot set pisteKm=null').values;
    const out = (setTableRows(markdown, values, applySet(verified.entry, values)) as { markdown: string }).markdown;
    expect(rowOf(out, 'pisteKm')).toMatch(/^\| pisteKm \| \(none\) \| owner \(\/spot set\) \| /);
  });
});
