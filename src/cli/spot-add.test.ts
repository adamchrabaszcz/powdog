import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { type ModelsFile, formatModels, formatSpots } from '../core/catalogue-format.ts';
import { ENTRY_MARKER, entryBlock, iconD2Marker } from '../core/spot-verify.ts';
import type { Catalogue, Spot } from '../core/spots.ts';

// `npm run spot-add` (#273, ADR 0022), run with Node in a folder of its own holding a copy of config/, so the
// repository's files are never written. Here, not in src/core, as it reads the repository's files (ADR 0010).

const ROOT = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, ROOT), 'utf8');
const SCRIPT = new URL('src/cli/spot-add.ts', ROOT).pathname;
const spotsText = read('config/spots.json');
const modelsText = read('config/models.json');

describe('the catalogue’s own layout (#273)', () => {
  it('formatSpots writes config/spots.json byte for byte', () => {
    expect(formatSpots(JSON.parse(spotsText) as Catalogue)).toBe(spotsText);
  });

  it('formatModels writes config/models.json byte for byte', () => {
    expect(formatModels(JSON.parse(modelsText) as ModelsFile)).toBe(modelsText);
  });
});

// A made-up touring hill in the Swiss Alps, far from every catalogue spot.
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
  avalanche: { feed: 'CH', region: 'CH-42' },
  dogs: 'unknown',
  ground: 'mixed',
  exposure: ['N'],
  webcams: [],
};

/** Runs spot-add on a comment in a fresh folder: its exit code, what it printed, and the folder's config files after. */
function run(comment: string | null): { code: number; out: string; spots: string; models: string } {
  const dir = mkdtempSync(`${tmpdir()}/spot-add-`);
  mkdirSync(`${dir}/config`);
  writeFileSync(`${dir}/config/spots.json`, spotsText);
  writeFileSync(`${dir}/config/models.json`, modelsText);
  const args = ['--disable-warning=ExperimentalWarning', SCRIPT];
  if (comment !== null) {
    writeFileSync(`${dir}/comment.md`, comment);
    args.push('comment.md');
  }
  let code = 0;
  let out: string;
  try {
    out = execFileSync(process.execPath, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], cwd: dir });
  } catch (e) {
    code = (e as { status: number }).status;
    out = (e as { stdout: string }).stdout;
  }
  return { code, out: out.trim(), spots: readFileSync(`${dir}/config/spots.json`, 'utf8'), models: readFileSync(`${dir}/config/models.json`, 'utf8') };
}

const comment = (e: unknown, covered: boolean | null = true) => `✅ Looks good.\n\n${entryBlock(e as Spot)}\n\n${iconD2Marker(covered)}\n<!-- spot-check:result -->\n`;

describe('npm run spot-add (#273)', () => {
  it('adds the entry in the file’s layout, prints its id, and leaves models.json alone where ICON-D2 covers it', () => {
    const r = run(comment(entry));
    expect([r.code, r.out]).toEqual([0, 'example-peak']);
    const spots = JSON.parse(r.spots) as Catalogue;
    expect(spots.spots.at(-1)).toEqual(entry);
    expect(r.spots).toBe(formatSpots(spots));
    expect(r.spots).toContain('      "avalanche": { "feed": "CH", "region": "CH-42" },\n      "dogs": "unknown",');
    expect(r.models).toBe(modelsText);
  });

  it('adds it to ICON-D2’s notAt when the comment says ICON-D2 has no data there', () => {
    const r = run(comment(entry, false));
    expect(r.code).toBe(0);
    const models = JSON.parse(r.models) as ModelsFile;
    expect(models.expectedGaps.icon_d2!.notAt.at(-1)).toBe('example-peak');
    expect(models.expectedGaps.icon_d2_eps!.notAt.at(-1)).toBe('example-peak');
    expect(r.models).toBe(formatModels(models));
  });

  it('exits 1 with the reason, writing nothing, for no file, no entry, a wrong shape, a failing check or a duplicate', () => {
    const cases: [string | null, RegExp][] = [
      [null, /^usage: npm run spot-add/],
      ['⚠️ The check failed.', /no verified entry/],
      [`${ENTRY_MARKER}\n\`\`\`json\n{ not json\n\`\`\``, /not valid JSON/],
      [comment({ ...entry, dogs: 'sometimes' }), /doesn't match config\/spots\.schema\.json: \/dogs/],
      [comment({ ...entry, baseElevationM: 2500 }), /the catalogue's checks fail: example-peak: base elevation 2500 m is not below top 2400 m/],
      [comment({ ...entry, id: 'szrenica', name: 'Szrenica', lat: 50.793, lon: 15.513 }), /checks fail: szrenica: duplicate id/],
      [comment({ ...entry, id: 'szrenica-top', lat: 50.794, lon: 15.513 }), /^already in the catalogue: szrenica$/],
    ];
    for (const [body, reason] of cases) {
      const r = run(body);
      expect([r.code, r.out], String(body)).toEqual([1, expect.stringMatching(reason)]);
      expect(r.spots).toBe(spotsText);
      expect(r.models).toBe(modelsText);
    }
  });
});
