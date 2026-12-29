import { describe, expect, it } from 'vitest';
import type { Spot } from './spots.ts';
import { DEFAULT_SPOT_VERIFY, ENTRY_MARKER, SOURCES_END, SOURCES_START, applyFindings, entryBlock, entryFromComment, iconD2Marker, sourceTable } from './spot-verify.ts';
import { VERIFIED_FIELDS, sourced, unsourced } from './spot-verify/finding.ts';
import { verifyTop } from './spot-verify/top.ts';

// A made-up touring hill, as the model proposes it.
const entry: Spot = {
  id: 'example-peak',
  name: 'Example Peak',
  country: 'CH',
  range: 'Example Alps',
  lat: 46.5,
  lon: 8.0,
  topElevationM: 2400,
  baseElevationM: 1500,
  lifts: false,
  avalanche: null,
  dogs: 'unknown',
  ground: 'mixed',
  exposure: ['N'],
  webcams: [],
  verify: ['avalanche', 'baseElevationM', 'exposure', 'dogs'],
};
// No weak fields, so these tests don't follow the calibration's list in DEFAULT_SPOT_VERIFY.
const strong = { weakFields: [] };
const covered = { covered: true, source: 'https://api.open-meteo.com/v1/forecast?x', note: 'ICON-D2 has data at the point' };

describe('applyFindings (#273)', () => {
  it('sets each sourced field and takes it out of verify, leaving the rest as the model made them', () => {
    const v = applyFindings(entry, [
      sourced('avalanche', { feed: 'CH', region: 'CH-42' }, 'https://example.com/bulletin', 'named'),
      sourced('baseElevationM', 1210, 'https://www.openstreetmap.org/node/1', 'parking', true),
      unsourced('exposure', 'no heights'),
      sourced('dogs', 'unknown', 'no dog rule known for this place'),
    ], strong);
    expect(v.entry).toMatchObject({ avalanche: { feed: 'CH', region: 'CH-42' }, baseElevationM: 1210, exposure: ['N'], range: 'Example Alps', verify: ['exposure'] });
    expect(v.osm).toBe(true);
    expect(v.rows.map((r) => [r.field, r.value, r.source])).toEqual([
      ['avalanche', '{"feed":"CH","region":"CH-42"}', 'https://example.com/bulletin'],
      ['baseElevationM', '1210', 'https://www.openstreetmap.org/node/1'],
      ['exposure', '["N"]', 'to verify'],
      ['dogs', '"unknown"', 'no dog rule known for this place'],
    ]);
    // The model's entry is left as it was.
    expect(entry.baseElevationM).toBe(1500);
  });

  it('puts a field it couldn’t source in verify when the model left it out, and drops an empty verify', () => {
    const { verify: _dropped, ...noVerify } = entry;
    expect(applyFindings(noVerify, [unsourced('ground', 'no land cover')]).entry.verify).toEqual(['ground']);
    expect(applyFindings({ ...entry, verify: ['dogs'] }, [sourced('dogs', 'leash', 'x')]).entry).not.toHaveProperty('verify');
  });

  it('writes the top’s height as the table’s first row, and keeps a to-confirm top in verify even when the model listed none (#412)', () => {
    const { verify: _dropped, ...noVerify } = entry;
    const v = applyFindings(noVerify, VERIFIED_FIELDS.filter((f) => f !== 'pisteKm' && f !== 'liftCount').map((f) => (f === 'topElevationM' ? verifyTop(2000, { what: 'ground', m: 2400 }, DEFAULT_SPOT_VERIFY, 2000) : unsourced(f, 'x'))), strong);
    expect(v.rows[0]).toMatchObject({ field: 'topElevationM', value: '2000' });
    expect(v.rows[0]!.check.map((l) => l.label)).toEqual(['topo map', 'Open-Meteo height']);
    expect(v.rows[0]!.note).toContain('still to verify');
    expect(v.entry.topElevationM).toBe(2000);
    expect(v.entry.verify).toContain('topElevationM');
    // Without the warning the top leaves verify, though the model listed it.
    const ok = applyFindings({ ...entry, verify: ['topElevationM'] }, [verifyTop(2380, { what: 'ground', m: 2400 }, DEFAULT_SPOT_VERIFY, 2380)], strong);
    expect(ok.entry).not.toHaveProperty('verify');
  });

  it('keeps a weak field in verify with its sourced value, so it never opens a pull request alone', () => {
    const v = applyFindings(entry, [sourced('exposure', ['S'], 'x', 'terrain')], { ...DEFAULT_SPOT_VERIFY, weakFields: ['exposure'] });
    expect(v.entry).toMatchObject({ exposure: ['S'], verify: expect.arrayContaining(['exposure']) });
    expect(v.rows[0]!.note).toContain('weak source');
  });
});

describe('sourceTable (#273)', () => {
  it('writes field | value | source | check between its markers, ICON-D2 last, crediting OpenStreetMap when used', () => {
    const v = applyFindings(entry, [sourced('ground', 'rocky', 'OpenStreetMap (Overpass)', 'scree 40%', true), unsourced('exposure', 'a | b')], strong, { overpassQuery: 'node(around:10,46.5,8);' });
    const table = sourceTable(v, { covered: false, source: 'https://api.open-meteo.com/v1/forecast?y', note: 'no data' });
    expect(table.split('\n')).toEqual([
      SOURCES_START,
      '| field | value | source | check |',
      '| --- | --- | --- | --- |',
      '| ground | "rocky" | OpenStreetMap (Overpass): scree 40% | [OSM map](https://www.openstreetmap.org/?mlat=46.5&mlon=8#map=15/46.5/8) · [overpass-turbo](https://overpass-turbo.eu/?Q=node%28around%3A10%2C46.5%2C8%29%3B&R) |',
      // A field to verify links where it's checked, at the spot's coordinates (#301).
      '| exposure | ["N"] | to verify: a \\| b | [topo map](https://mapy.com/en/turisticka?source=coor&id=8%2C46.5&x=8&y=46.5&z=15) · [Open-Meteo height](https://api.open-meteo.com/v1/elevation?latitude=46.5&longitude=8) |',
      '| ICON-D2 (config/models.json) | outside its area | [api.open-meteo.com](https://api.open-meteo.com/v1/forecast?y): no data |  |',
      '',
      '[© OpenStreetMap contributors (ODbL)](https://www.openstreetmap.org/copyright)',
      '<!-- spot-verify:icon-d2 outside -->',
      SOURCES_END,
    ]);
    expect(sourceTable(applyFindings(entry, []), covered)).not.toContain('OpenStreetMap');
  });
});

describe('entryFromComment (#273)', () => {
  const comment = (entryText: string, icon = iconD2Marker(false)) => `✅ Looks good.\n\n\`\`\`json\n{"id":"the-models-own"}\n\`\`\`\n\n${ENTRY_MARKER}\n\`\`\`json\n${entryText}\n\`\`\`\n\n${icon}\n<!-- spot-check:result -->\n`;

  it('reads the json block after the marker, not the model’s own, and ICON-D2’s coverage', () => {
    expect(entryFromComment(comment(JSON.stringify(entry, null, 2)))).toEqual({ entry, iconD2: false });
    expect(entryFromComment(comment('{"id":"x"}', iconD2Marker(true)))).toEqual({ entry: { id: 'x' }, iconD2: true });
    expect(entryFromComment(comment('{"id":"x"}', iconD2Marker(null)))).toMatchObject({ iconD2: null });
    expect(entryFromComment(comment('{"id":"x"}', ''))).toMatchObject({ iconD2: null });
    // Code's block comes last: an earlier marker, as a model might write one, isn't read.
    expect(entryFromComment(`${ENTRY_MARKER}\n\`\`\`json\n{"id":"injected"}\n\`\`\`\n${iconD2Marker(true)}\n${comment('{"id":"x"}')}`)).toEqual({ entry: { id: 'x' }, iconD2: false });
  });

  it('round-trips the block code writes, the owner’s edits included, with Windows line ends', () => {
    expect(entryFromComment(entryBlock(entry))).toEqual({ entry, iconD2: null });
    const edited = entryBlock({ ...entry, name: 'Example Peak North' }).replace(/\n/g, '\r\n');
    expect(entryFromComment(edited)).toMatchObject({ entry: { name: 'Example Peak North' } });
  });

  it('gives a reason, never the comment’s text, when there’s no marker, no block or no JSON', () => {
    expect(entryFromComment('⚠️ The check failed.')).toEqual({ error: 'the comment has no verified entry (its marker is missing)' });
    expect(entryFromComment(`${ENTRY_MARKER}\nno block`)).toEqual({ error: 'the comment has no ```json block after the entry marker' });
    expect(entryFromComment(comment('{ secret text'))).toEqual({ error: "the comment's entry is not valid JSON" });
  });
});
