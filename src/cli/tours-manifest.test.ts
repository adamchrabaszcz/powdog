import { readFileSync } from 'node:fs';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import schema from '../../config/tours-builds.schema.json' with { type: 'json' };
import namesSchema from '../../config/tours-names.schema.json' with { type: 'json' };
import type { ToursBuild, ToursBuilds } from '../core/tours-builds.ts';
import type { NamedLoop, ToursNames } from '../core/tours-names.ts';
import { NAMES_VERSION } from '../core/tours/loop-names.ts';
import {
  KEEP_RUNS,
  cleanReason,
  fileFacts,
  loopsChanged,
  manifestText,
  namesText,
  nextManifest,
  nextNames,
  parseArgs,
  prTable,
  pruneRuns,
  retrySpots,
  runOutcome,
  spotOutcome,
  uploadsOf,
  withUploadFailures,
} from './tours-manifest.ts';

// `npm run tours-manifest` (#353, ADR 0025): the tours workflow's manifest, its pull request's table, the keys to
// upload and the old builds to delete, on made-up spots and files.

const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
/** A file as read, with a made-up hash from its length. */
const read = (text: string) => ({ text, sha256: text.length.toString(16).padStart(64, '0') });
const CATALOGUE = ['aa', 'bb', 'cc', 'dd'];
const RUN = '900';

/** A tours file's text for the spot, with this many loops and the OSM data's date. */
const fileText = (spot: string, loops: number, osmDate = '2026-12-20T08:00:00Z') =>
  JSON.stringify({
    type: 'FeatureCollection',
    meta: { spot, osmDate },
    features: [
      ...Array.from({ length: loops }, () => ({ type: 'Feature', properties: { layer: 'loop-main' } })),
      { type: 'Feature', properties: { layer: 'loop-up' } },
      { type: 'Feature', properties: { layer: 'steep' } },
    ],
  });
const old = (run: string, over: Partial<ToursBuild> = {}, spot = 'aa'): ToursBuild => ({
  run,
  key: `builds/${run}/${spot}.json`,
  bytes: 800_000,
  sha256: 'a'.repeat(64),
  osmDate: '2026-12-01T08:00:00Z',
  loops: 10,
  ...over,
});
const result = (built: string[], failed: { id: string; reason: string; cause?: 'overpass' }[] = []) => ({ built, failed, removed: [] });

describe('spotOutcome', () => {
  it('takes a built spot’s file: its size, hash, OSM date and loops', () => {
    const file = read(fileText('aa', 3));
    expect(spotOutcome('aa', result(['aa']), file)).toEqual({ id: 'aa', bytes: file.text.length, sha256: file.sha256, osmDate: '2026-12-20T08:00:00Z', loops: 3, split: [] });
  });

  it('summarises the split loops for scoring, lift loops left out (#340)', () => {
    const loop = (props: Record<string, unknown>) => ({ type: 'Feature', properties: { layer: 'loop-main', ...props } });
    const text = JSON.stringify({
      type: 'FeatureCollection',
      meta: { spot: 'aa', osmDate: '2026-12-20T08:00:00Z' },
      features: [
        { type: 'Feature', properties: { layer: 'base', id: 0, mode: 'split', ele: 812 } },
        { type: 'Feature', properties: { layer: 'base', id: 1, mode: 'lift', ele: 1010 } },
        { type: 'Feature', properties: { layer: 'base', id: 2, mode: 'split', ele: 1040 } },
        loop({ loop: 0, base: 0, mode: 'split', top: { name: 'Example Peak', ele: 1557 }, steepestDeg: 32, aspects: ['N', 'NE'], zones: [{ osm: 'relation/1', dogs: 'leash' }, { osm: 'relation/2', dogs: 'banned' }] }),
        loop({ loop: 1, base: 1, mode: 'lift', top: { name: 'Example Ridge', ele: 1500 }, steepestDeg: 20, aspects: ['S'], zones: [] }),
        loop({ loop: 2, base: 2, mode: 'split', top: { name: null, ele: 1362 }, steepestDeg: 24, aspects: ['W'], zones: [{ osm: 'relation/1', dogs: 'leash' }] }),
      ],
    });
    const facts = fileFacts('aa', read(text));
    expect(facts).toMatchObject({ loops: 3 });
    expect((facts as { split: unknown }).split).toEqual([
      { steepestDeg: 32, aspects: ['N', 'NE'], dogBan: true, startM: 812, topM: 1557 },
      { steepestDeg: 24, aspects: ['W'], dogBan: false, startM: 1040, topM: 1362 },
    ]);
    const { manifest } = nextManifest({ spots: {} }, RUN, runOutcome([spotOutcome('aa', result(['aa']), read(text))]), CATALOGUE);
    expect(manifest.spots.aa!.split).toHaveLength(2);
    expect(validate(manifest)).toBe(true);
  });

  it('keeps an old entry as it is: one built before the summary gets no split (#340)', () => {
    const before: ToursBuilds = { spots: { aa: old('800'), bb: old('800', { split: [{ steepestDeg: 25, aspects: ['S'], dogBan: false, startM: 900, topM: 1300 }] }, 'bb') } };
    const { manifest } = nextManifest(before, RUN, { built: [], failed: [] }, CATALOGUE);
    expect(manifest.spots.aa).toStrictEqual(before.spots.aa);
    expect(manifest.spots.aa).not.toHaveProperty('split');
    expect(manifest.spots.bb).toStrictEqual(before.spots.bb);
    expect(manifestText(manifest)).not.toContain('"split": null');
    expect(validate(manifest)).toBe(true);
  });

  it('counts the size in bytes, not characters', () => {
    const text = fileText('aa', 0).replace('FeatureCollection', 'FeatureCollection’');
    expect((spotOutcome('aa', result(['aa']), read(text)) as { bytes: number }).bytes).toBe(text.length + 2);
  });

  it('says why a spot failed: its own reason, a job that never finished, a file missing or not its own', () => {
    expect(spotOutcome('aa', result([], [{ id: 'aa', reason: 'Overpass: HTTP 503, 5 tries' }]), null)).toEqual({ id: 'aa', reason: 'Overpass: HTTP 503, 5 tries' });
    expect(spotOutcome('aa', null, read(fileText('aa', 1)))).toEqual({ id: 'aa', reason: "the build job didn't finish, see the run" });
    expect(spotOutcome('aa', result(['aa']), null)).toEqual({ id: 'aa', reason: 'the built file is missing' });
    expect(spotOutcome('aa', result(['aa']), read(fileText('bb', 1)))).toEqual({ id: 'aa', reason: "the built file isn't this spot's" });
    expect(spotOutcome('aa', result(['aa']), read('{"meta":'))).toEqual({ id: 'aa', reason: "the built file isn't JSON" });
    expect(fileFacts('aa', read(JSON.stringify({ meta: { spot: 'aa' } })))).toBe('the built file has no OpenStreetMap date');
  });
});

describe('retrySpots', () => {
  const plan = [
    { id: 'aa', tiles: 'N50E015' },
    { id: 'bb', tiles: 'N49E019' },
    { id: 'cc', tiles: 'N49E020' },
    { id: 'dd', tiles: 'N47E013' },
  ];

  it('gives the plan’s entries, with their tiles, of only the spots Overpass never answered for', () => {
    const results: Record<string, ReturnType<typeof result>> = {
      aa: result([], [{ id: 'aa', reason: 'Overpass: no answer, 5 tries', cause: 'overpass' }]),
      bb: result([], [{ id: 'bb', reason: 'Overpass: HTTP 400' }]),
      cc: result(['cc']),
    };
    // dd's job wrote no result: not retried
    expect(retrySpots(plan, (id) => results[id] ?? null)).toEqual([{ id: 'aa', tiles: 'N50E015' }]);
  });

  it('gives [] when no spot failed on Overpass', () => {
    expect(retrySpots(plan, (id) => result([id]))).toEqual([]);
    expect(retrySpots(plan, () => null)).toEqual([]);
    expect(retrySpots([], () => null)).toEqual([]);
  });
});

describe('a retried spot (#367)', () => {
  const before: ToursBuilds = { spots: { aa: old('800'), bb: old('800', {}, 'bb') } };

  it('built on its retry: the table says so, and the manifest takes the build', () => {
    const outcome = runOutcome([spotOutcome('aa', { ...result(['aa']), retried: true }, read(fileText('aa', 12)))]);
    expect(outcome.built[0]).toMatchObject({ id: 'aa', retried: true });
    const { manifest } = nextManifest(before, RUN, outcome, CATALOGUE);
    expect(manifest.spots.aa).toMatchObject({ run: '900', key: 'builds/900/aa.json', loops: 12 });
    expect(manifest.spots.aa).not.toHaveProperty('retried');
    expect(validate(manifest)).toBe(true);
    expect(prTable(before, manifest, outcome, [], CATALOGUE)).toMatch(/\| `aa` \| 12 \| [^\n]* UTC \| \+2 loops, [^\n|]* \(retried\) \|\n/);
  });

  it('failed on its retry too: the table says it failed after a retry, its previous build stays', () => {
    const outcome = runOutcome([
      spotOutcome('bb', { ...result([], [{ id: 'bb', reason: 'Overpass: no answer, 5 tries', cause: 'overpass' }]), retried: true }, null),
      spotOutcome('cc', { ...result([], [{ id: 'cc', reason: 'Overpass: no answer, 5 tries', cause: 'overpass' }]), retried: true }, null),
    ]);
    const { manifest } = nextManifest(before, RUN, outcome, CATALOGUE);
    expect(manifest.spots.bb).toEqual(before.spots.bb);
    expect(manifest.spots).not.toHaveProperty('cc');
    const table = prTable(before, manifest, outcome, [], CATALOGUE);
    expect(table).toContain('| `bb` | 10 | 800 kB | 2026-12-01 08:00 UTC | **failed** after a retry, the previous build stays: Overpass: no answer, 5 tries |');
    expect(table).toContain('| `cc` | – | – | – | **failed** after a retry, no file yet: Overpass: no answer, 5 tries |');
  });

  it('a spot not retried says nothing of a retry', () => {
    const outcome = runOutcome([spotOutcome('aa', result(['aa']), read(fileText('aa', 12))), spotOutcome('bb', result([], [{ id: 'bb', reason: 'x' }]), null)]);
    const table = prTable(before, nextManifest(before, RUN, outcome, CATALOGUE).manifest, outcome, [], CATALOGUE);
    expect(table).not.toContain('retr');
  });
});

describe('cleanReason', () => {
  it('keeps a reason on one line, at most 300 characters, and out of the table’s and the page’s markup', () => {
    expect(cleanReason('tile X:\n  HTTP 404\r\n')).toBe('tile X: HTTP 404');
    expect(cleanReason('a | b <script> `c`')).toBe("a \\| b &lt;script> 'c'");
    expect(cleanReason('x'.repeat(400))).toHaveLength(300);
    expect(cleanReason(' \n ')).toBe('failed');
  });
});

describe('withUploadFailures and uploadsOf', () => {
  const outcome = runOutcome([spotOutcome('aa', result(['aa']), read(fileText('aa', 1))), spotOutcome('bb', result(['bb']), read(fileText('bb', 2))), { id: 'cc', reason: 'x' }]);

  it('uploads each built spot to builds/<run>/<id>.json, and only those', () => {
    expect(uploadsOf(RUN, outcome)).toEqual([
      { id: 'aa', key: 'builds/900/aa.json' },
      { id: 'bb', key: 'builds/900/bb.json' },
    ]);
  });

  it('makes a spot whose upload failed a failed one: its previous build stays', () => {
    const after = withUploadFailures(outcome, ['bb']);
    expect(after.built.map((b) => b.id)).toEqual(['aa']);
    expect(after.failed).toEqual([
      { id: 'cc', reason: 'x' },
      { id: 'bb', reason: 'the upload to R2 failed' },
    ]);
  });
});

describe('nextManifest', () => {
  it('puts the run’s builds over the old ones, keeps a failed spot’s previous build, in the catalogue’s order', () => {
    const before: ToursBuilds = { spots: { bb: old('800', {}, 'bb'), aa: old('800') } };
    const outcome = runOutcome([spotOutcome('aa', result(['aa']), read(fileText('aa', 4))), { id: 'bb', reason: 'x' }, spotOutcome('cc', result(['cc']), read(fileText('cc', 0)))]);
    const { manifest, removed } = nextManifest(before, RUN, outcome, CATALOGUE);
    expect(Object.keys(manifest.spots)).toEqual(['aa', 'bb', 'cc']);
    expect(manifest.spots.aa).toMatchObject({ run: '900', key: 'builds/900/aa.json', loops: 4 });
    expect(manifest.spots.bb).toEqual(before.spots.bb);
    expect(manifest.spots.cc).toMatchObject({ run: '900', key: 'builds/900/cc.json', loops: 0 });
    expect(removed).toEqual([]);
    expect(validate(manifest)).toBe(true);
  });

  it('drops the spots that left the catalogue and lists them', () => {
    const before: ToursBuilds = { spots: { aa: old('800'), gone: old('800', {}, 'gone') } };
    const { manifest, removed } = nextManifest(before, RUN, { built: [], failed: [] }, CATALOGUE);
    expect(manifest).toEqual({ spots: { aa: before.spots.aa } });
    expect(removed).toEqual(['gone']);
  });

  it('writes a file that matches its schema, its fields in order, one per line', () => {
    const { manifest } = nextManifest({ spots: {} }, RUN, runOutcome([spotOutcome('aa', result(['aa']), read(fileText('aa', 2)))]), CATALOGUE);
    const text = manifestText(manifest);
    expect(validate(JSON.parse(text))).toBe(true);
    expect(text).toMatch(/^\{\n {2}"\$schema": "\.\/tours-builds\.schema\.json",\n {2}"spots": \{\n {4}"aa": \{\n {6}"run": "900",\n {6}"key": "builds\/900\/aa\.json",\n {6}"bytes": /);
    expect(text.endsWith('}\n')).toBe(true);
    expect(manifestText({ spots: {} })).toBe('{\n  "$schema": "./tours-builds.schema.json",\n  "spots": {}\n}\n');
  });
});

describe('nextNames and namesText (#443)', () => {
  const validateNames = new Ajv2020({ allErrors: true, strict: false }).compile(namesSchema);
  const loop = (name: string, mode: 'split' | 'lift' = 'split'): NamedLoop => ({ mode, name, side: 'S', line: [[19.1, 49.6], [19.1, 49.59]] });
  const before: ToursNames = { version: NAMES_VERSION, spots: { bb: [loop('Example Peak S')], aa: [loop('Example Ridge N')], cc: [loop('Example Hut W')], gone: [loop('Example Gone E')] } };
  // aa built with its new loops, bb failed, cc built but its result has no loops, dd built with none
  const outcome = runOutcome([spotOutcome('aa', result(['aa']), read(fileText('aa', 2))), { id: 'bb', reason: 'x' }, spotOutcome('cc', result(['cc']), read(fileText('cc', 1))), spotOutcome('dd', result(['dd']), read(fileText('dd', 0)))]);
  const fromResults: Record<string, NamedLoop[]> = { aa: [loop('Example Ridge – Example Village N'), loop('Example Ridge S', 'lift')], dd: [] };
  const loopsOf = (id: string) => fromResults[id] ?? null;

  it('gives a built spot its new loops, keeps a failed one’s, drops a removed one’s, in the catalogue’s order, at the rules’ version', () => {
    const next = nextNames(before, outcome, loopsOf, CATALOGUE);
    expect(next.version).toBe(NAMES_VERSION);
    expect(Object.keys(next.spots)).toEqual(['aa', 'bb', 'cc', 'dd']);
    expect(next.spots.aa).toEqual(fromResults.aa);
    expect(next.spots.bb).toEqual(before.spots.bb);
    expect(next.spots.cc).toEqual(before.spots.cc);
    expect(next.spots.dd).toEqual([]);
    expect(next.spots).not.toHaveProperty('gone');
    expect(validateNames(JSON.parse(namesText(next)))).toBe(true);
  });

  it('keeps no old names made by other rules: a failed spot’s are dropped, so its next build is named by the rules', () => {
    const next = nextNames({ ...before, version: NAMES_VERSION + 1 }, outcome, loopsOf, CATALOGUE);
    expect(next).toEqual({ version: NAMES_VERSION, spots: { aa: fromResults.aa, dd: [] } });
  });

  it('starts from no names when there is no old file', () => {
    expect(nextNames(null, outcome, loopsOf, CATALOGUE)).toEqual({ version: NAMES_VERSION, spots: { aa: fromResults.aa, dd: [] } });
  });

  it('writes one loop a line, its fields in order, so the pull request’s diff shows each name', () => {
    const text = namesText({ version: NAMES_VERSION, spots: { aa: [{ name: 'Example Peak S', line: [[19.1, 49.6], [19.1, 49.59]], side: 'S', mode: 'split' } as NamedLoop, loop('Example Hut W', 'lift')], dd: [] } });
    expect(text).toBe(
      [
        '{',
        '  "$schema": "./tours-names.schema.json",',
        `  "version": ${NAMES_VERSION},`,
        '  "spots": {',
        '    "aa": [',
        '      {"mode":"split","name":"Example Peak S","side":"S","line":[[19.1,49.6],[19.1,49.59]]},',
        '      {"mode":"lift","name":"Example Hut W","side":"S","line":[[19.1,49.6],[19.1,49.59]]}',
        '    ],',
        '    "dd": []',
        '  }',
        '}',
        '',
      ].join('\n'),
    );
    expect(validateNames(JSON.parse(text))).toBe(true);
  });

  it('writes the committed file back to the same text, whatever names a rebuild left in it (#450)', () => {
    const committed = readFileSync(new URL('../../config/tours-names.json', import.meta.url), 'utf8');
    const { version, spots } = JSON.parse(committed);
    expect(namesText({ version, spots })).toBe(committed);
  });

  it('writes the empty file’s text for no names', () => {
    expect(namesText({ version: NAMES_VERSION, spots: {} })).toBe(`{\n  "$schema": "./tours-names.schema.json",\n  "version": ${NAMES_VERSION},\n  "spots": {}\n}\n`);
  });
});

describe('loopsChanged (#455)', () => {
  const loop = (name: string, mode: 'split' | 'lift' = 'split'): NamedLoop => ({ mode, name, side: 'N', line: [[19.1, 49.6], [19.1, 49.59]] });
  const names = (spots: Record<string, NamedLoop[]>, version = NAMES_VERSION): ToursNames => ({ version, spots });
  const before = names({ aa: [loop('Example Peak N'), loop('Example Ridge E', 'lift')], bb: [loop('Example Hut S')], gone: [loop('Example Gone W')] });

  it('lists the loops that came and went in a table behind one summary line: a row each, added first, the spot named once', () => {
    const next = names({ aa: [loop('Example Peak N'), loop('Example Ridge E'), loop('Example Col W', 'lift')], bb: [loop('Example Hut S')], cc: [loop('Example New S'), loop('Example New N')] });
    expect(loopsChanged(before, next, CATALOGUE)).toBe(
      '<details><summary><b>Loops changed:</b> 2 spots, +4 −1</summary>\n\n' +
        '| Spot | | Loop | Mode |\n' +
        '| --- | :---: | --- | --- |\n' +
        '| `aa` | + | Example Ridge E | split |\n' +
        '|  | + | Example Col W | lift |\n' +
        '|  | − | Example Ridge E | lift |\n' +
        '| `cc` | + | 2 loops, new spot | |\n' +
        '\n</details>\n',
    );
  });

  it('leaves out a spot whose loops all came back, and a failed spot keeping its old names', () => {
    expect(loopsChanged(before, names({ aa: before.spots.aa!, bb: before.spots.bb! }), CATALOGUE)).toBe('**Loops changed:** none, every spot kept its loops.\n');
  });

  it('says once that the names were reset when the old ones were made by other rules, and nothing without an old file', () => {
    expect(loopsChanged(names(before.spots, NAMES_VERSION - 1), names({ aa: [loop('Example Peak N')] }), CATALOGUE)).toBe(
      `**Loops changed:** names reset, naming rules ${NAMES_VERSION - 1} → ${NAMES_VERSION}: every loop named afresh.\n`,
    );
    expect(loopsChanged(null, names({ aa: [loop('Example Peak N')] }), CATALOGUE)).toBe('');
  });

  it('counts a spot that lost all its loops, and writes a name as text: no HTML, no Markdown, no mention or issue link', () => {
    const out = loopsChanged(names({ aa: [loop('Example <b>Peak</b> & Co N')] }), names({ aa: [] }), CATALOGUE);
    expect(out).toContain('<summary><b>Loops changed:</b> 1 spot, +0 −1</summary>');
    expect(out).toContain('| `aa` | − | Example &lt;b&gt;Peak&lt;/b&gt; &amp; Co N | split |');
    const md = loopsChanged(names({ aa: [loop('[x](https://example.com) *a* _b_ `c` \\ | @someone #12')] }), names({ aa: [] }), CATALOGUE);
    expect(md).toContain('| \\[x\\](https://example.com) \\*a\\* \\_b\\_ \\`c\\` \\\\ \\| @⁠someone #⁠12 | split |');
  });
});

describe('prTable', () => {
  it('has one line per spot built or failed: loops, size, OSM date, the change since the last build; failed spots plainly', () => {
    const before: ToursBuilds = {
      spots: { aa: old('800', { loops: 10, bytes: 800_000 }), bb: old('800', { loops: 5, bytes: 1_500_000 }, 'bb'), cc: old('800', {}, 'cc'), gone: old('800', {}, 'gone') },
    };
    const outcome = runOutcome([
      { id: 'aa', bytes: 831_000, sha256: 'b'.repeat(64), osmDate: '2026-12-20T08:05:00Z', loops: 12 },
      { id: 'bb', bytes: 1_500_000, sha256: 'b'.repeat(64), osmDate: '2026-12-20T08:05:00Z', loops: 4 },
      { id: 'cc', reason: 'Overpass: HTTP 503, 5 tries' },
      { id: 'dd', reason: "the build job didn't finish, see the run" },
    ]);
    const { manifest, removed } = nextManifest(before, RUN, outcome, CATALOGUE);
    expect(prTable(before, manifest, outcome, removed, CATALOGUE)).toBe(
      [
        '**Built:** 2 of 4, **failed:** 2',
        '',
        '| Spot | Loops | Size | OpenStreetMap data | Since the last build |',
        '| --- | ---: | ---: | --- | --- |',
        '| `aa` | 12 | 831 kB | 2026-12-20 08:05 UTC | +2 loops, +31 kB |',
        '| `bb` | 4 | 1.5 MB | 2026-12-20 08:05 UTC | −1 loop |',
        '| `cc` | 10 | 800 kB | 2026-12-01 08:00 UTC | **failed**, the previous build stays: Overpass: HTTP 503, 5 tries |',
        "| `dd` | – | – | – | **failed**, no file yet: the build job didn't finish, see the run |",
        '',
        '**Removed (1), no longer in the catalogue:** `gone`',
        '',
        '**Live once merged and deployed:** 3 spots, 3.1 MB in all.',
        '',
      ].join('\n'),
    );
  });

  it('says a new spot is new, the same file is the same, and a different file of the same size and loops so', () => {
    const before: ToursBuilds = { spots: { bb: old('800', {}, 'bb'), cc: old('800', {}, 'cc') } };
    const outcome = runOutcome([
      { id: 'aa', bytes: 5_000, sha256: 'c'.repeat(64), osmDate: '2026-12-20T08:00:00Z', loops: 0 },
      { id: 'bb', bytes: 800_000, sha256: 'a'.repeat(64), osmDate: '2026-12-01T08:00:00Z', loops: 10 },
      { id: 'cc', bytes: 800_000, sha256: 'd'.repeat(64), osmDate: '2026-12-20T08:00:00Z', loops: 10 },
    ]);
    const table = prTable(before, nextManifest(before, RUN, outcome, CATALOGUE).manifest, outcome, [], CATALOGUE);
    expect(table).toContain('| `aa` | 0 | 5 kB | 2026-12-20 08:00 UTC | new |');
    expect(table).toContain('| `bb` | 10 | 800 kB | 2026-12-01 08:00 UTC | same file |');
    expect(table).toContain('| `cc` | 10 | 800 kB | 2026-12-20 08:00 UTC | same loops and size |');
    expect(table.startsWith('**Built:** 3 of 3\n')).toBe(true);
    expect(table).not.toContain('Removed');
  });

  it('for a run that only removes spots: no table, the removed ones and what stays live', () => {
    const before: ToursBuilds = { spots: { aa: old('800'), gone: old('800', {}, 'gone') } };
    const { manifest, removed } = nextManifest(before, RUN, { built: [], failed: [] }, CATALOGUE);
    expect(prTable(before, manifest, { built: [], failed: [] }, removed, CATALOGUE)).toBe(
      '**Built:** 0 of 0\n\n**Removed (1), no longer in the catalogue:** `gone`\n\n**Live once merged and deployed:** 1 spot, 800 kB in all.\n',
    );
  });
});

describe('pruneRuns', () => {
  const listed = (runs: number[]) => runs.map((r) => `builds/${r}/`);

  it('deletes the run folders no manifest names, past the newest five', () => {
    expect(KEEP_RUNS).toBe(5);
    const live: ToursBuilds = { spots: { aa: old('101'), bb: old('103', {}, 'bb') } };
    const pending: ToursBuilds = { spots: { aa: old('110'), bb: old('103', {}, 'bb') } };
    // newest first: 110…106 stay as the newest five; 103 and 101 are named; 105, 104 and 102 go
    expect(pruneRuns(listed([101, 102, 103, 104, 105, 106, 107, 108, 109, 110]), [pending, live])).toEqual(['builds/105/', 'builds/104/', 'builds/102/']);
  });

  it('keeps everything while there are five runs or fewer, and sorts run ids as numbers', () => {
    expect(pruneRuns(listed([3, 1, 2]), [{ spots: {} }])).toEqual([]);
    expect(pruneRuns(listed([9, 10, 11, 12, 13, 100]), [{ spots: {} }])).toEqual(['builds/9/']);
    expect(pruneRuns(listed([9, 10, 11]), [{ spots: {} }], 1)).toEqual(['builds/10/', 'builds/9/']);
  });

  it('never touches anything that isn’t a run’s folder', () => {
    expect(pruneRuns(['builds/', 'builds/x/', 'builds/../', 'other/1/', 'builds/01/', 'None', ...listed([1, 2, 3, 4, 5, 6, 6])], [{ spots: {} }])).toEqual(['builds/1/']);
  });
});

describe('parseArgs', () => {
  it('reads --retry with the spots and the plan, and nothing of the other uses', () => {
    expect(parseArgs(['--retry', '--spots', 'aa bb', '--artifacts', 'a', '--plan', 'plan.json'])).toEqual({ mode: 'retry', spots: ['aa', 'bb'], artifacts: 'a', plan: 'plan.json' });
    for (const args of [
      ['--retry', '--spots', 'aa'],
      ['--retry', '--plan', 'plan.json'],
      ['--spots', 'aa', '--plan', 'plan.json'],
      ['--retry', '--spots', 'aa', '--plan', ''],
      ['--retry', '--spots', '../aa', '--plan', 'plan.json'],
      ['--retry', '--spots', 'aa', '--plan', 'plan.json', '--run', '900'],
      ['--retry', '--spots', 'aa', '--plan', 'plan.json', '--keys'],
      ['--retry', '--spots', 'aa', '--plan', 'plan.json', '--body', 'b.md'],
      ['--prune', 'runs.txt', '--manifest', 'a.json', '--retry'],
    ])
      expect(parseArgs(args), args.join(' ')).toHaveProperty('error');
  });

  it('reads the three uses', () => {
    expect(parseArgs(['--run', '900', '--spots', 'aa bb', '--keys'])).toEqual({ mode: 'keys', run: '900', spots: ['aa', 'bb'], artifacts: 'artifacts', uploadFailed: null, body: null });
    expect(parseArgs(['--run', '900', '--spots', '', '--artifacts', 'a', '--upload-failed', 'f.txt', '--body', 'b.md'])).toEqual({
      mode: 'write',
      run: '900',
      spots: [],
      artifacts: 'a',
      uploadFailed: 'f.txt',
      body: 'b.md',
    });
    expect(parseArgs(['--prune', 'runs.txt', '--manifest', 'a.json', '--manifest', 'b.json'])).toEqual({ mode: 'prune', listing: 'runs.txt', manifests: ['a.json', 'b.json'] });
  });

  it('refuses a bad run id or spot id, both or neither of --keys and --body, a prune without a manifest, an unknown option', () => {
    for (const args of [
      ['--run', '../1', '--spots', 'aa', '--keys'],
      ['--run', '900', '--spots', '../aa', '--keys'],
      ['--spots', 'aa', '--keys'],
      ['--run', '900', '--keys'],
      ['--run', '900', '--spots', 'aa'],
      ['--run', '900', '--spots', 'aa', '--keys', '--body', 'b.md'],
      ['--run', '900', '--spots', 'aa', '--body'],
      ['--prune', 'runs.txt'],
      ['--prune', 'runs.txt', '--manifest', 'a.json', '--run', '900'],
      ['--wat'],
    ])
      expect(parseArgs(args), args.join(' ')).toHaveProperty('error');
  });
});
