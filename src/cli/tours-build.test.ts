import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { DEFAULT_TOURS } from '../core/tours/settings.ts';
import type { ToursFile } from '../core/tours/tours-file.ts';
import { validateToursFile } from '../core/tours/validate.ts';
import { OSM_DATE, SPOT, fakeFetch, overpassAnswer } from './tours.fixture.ts';
import { type BuildDeps, buildTours, checkIds, exitCodeOf, parseArgs } from './tours-build.ts';

// `npm run tours-build` (#337, ADR 0024) on the made-up valley, in folders of their own, with a `fetch` that serves it.

const SMALL = { ...DEFAULT_TOURS, areaKm: 1 };
const NOW = new Date('2026-12-26T10:11:12.345Z');
const ok = { status: 200, body: overpassAnswer() };

function setup(served: Parameters<typeof fakeFetch>[0], over: Partial<BuildDeps> = {}) {
  const root = mkdtempSync(`${tmpdir()}/tours-build-`);
  const out = `${root}/out`;
  const f = fakeFetch(served);
  const deps: BuildDeps = { catalogue: [SPOT], dogRules: { rules: [] }, env: f.env(`${root}/cache`), now: () => NOW, settings: SMALL, ...over };
  return { out, deps, f };
}

describe('buildTours', () => {
  it('writes a valid file for a spot: compact JSON, its header from the data and the clock, no temporary file left', async () => {
    const { out, deps } = setup({ overpass: [ok] });
    const result = await buildTours({ spots: [SPOT.id], out }, deps);
    expect(result).toEqual({ built: [SPOT.id], failed: [], removed: [] });
    expect(readdirSync(out)).toEqual([`${SPOT.id}.json`]);
    const text = readFileSync(`${out}/${SPOT.id}.json`, 'utf8');
    expect(text).not.toMatch(/\n/);
    const file = JSON.parse(text) as ToursFile;
    expect(validateToursFile(file)).toEqual([]);
    expect(file.meta).toMatchObject({ spot: SPOT.id, built: '2026-12-26T10:11:12Z', osmDate: OSM_DATE });
    expect(file.features.length).toBeGreaterThan(0);
    expect(exitCodeOf(result)).toBe(0);
  });

  it('keeps the previous file byte for byte, and says why, when Overpass is down after its tries', async () => {
    const { out, deps, f } = setup({ overpass: [{ status: 503 }] });
    mkdirSync(out);
    writeFileSync(`${out}/${SPOT.id}.json`, 'the previous file');
    const result = await buildTours({ spots: [SPOT.id], out }, deps);
    expect(result.built).toEqual([]);
    // Overpass used up its tries: the one cause the workflow builds the spot once more for (#367)
    expect(result.failed).toEqual([{ id: SPOT.id, reason: 'Overpass: HTTP 503, 5 tries', cause: 'overpass' }]);
    expect(readFileSync(`${out}/${SPOT.id}.json`, 'utf8')).toBe('the previous file');
    expect(readdirSync(out)).toEqual([`${SPOT.id}.json`]);
    expect(f.waits).toEqual([10_000, 20_000, 40_000, 80_000]);
    expect(exitCodeOf(result)).toBe(1);
  });

  it('builds a spot on its second go when Overpass, busy through the first one’s tries, answers then (#367)', async () => {
    const busy = { status: 503 };
    const { out, deps } = setup({ overpass: [busy, busy, ok] });
    const env = { ...deps.env, retry: { tries: 2, firstWaitMs: 1, statuses: [503] } };
    const first = await buildTours({ spots: [SPOT.id], out }, { ...deps, env });
    expect(first.failed).toEqual([{ id: SPOT.id, reason: 'Overpass: HTTP 503, 2 tries', cause: 'overpass' }]);
    const second = await buildTours({ spots: [SPOT.id], out }, { ...deps, env });
    expect(second).toEqual({ built: [SPOT.id], failed: [], removed: [] });
    expect(readdirSync(out)).toEqual([`${SPOT.id}.json`]);
  });

  it('gives no Overpass cause for an answer waiting won’t mend', async () => {
    const tiny = { tries: 2, firstWaitMs: 1, statuses: [503] };
    for (const reply of [{ status: 400 }, { status: 200, body: { elements: [] } }]) {
      const { out, deps } = setup({ overpass: [reply] });
      const result = await buildTours({ spots: [SPOT.id], out }, { ...deps, env: { ...deps.env, retry: tiny } });
      expect(result.failed, String(reply.status)).toHaveLength(1);
      expect(result.failed[0], String(reply.status)).not.toHaveProperty('cause');
    }
  });

  it('keeps the previous file when a tile is missing, with no Overpass cause', async () => {
    const { out, deps } = setup({ overpass: [ok], tile: 404 });
    mkdirSync(out);
    writeFileSync(`${out}/${SPOT.id}.json`, 'the previous file');
    const result = await buildTours({ spots: [SPOT.id], out }, deps);
    expect(result.failed[0]!.reason).toMatch(/^tile Copernicus_DSM_COG_10_N50_00_E015_00_DEM: HTTP 404/);
    expect(result.failed[0]).not.toHaveProperty('cause');
    expect(readFileSync(`${out}/${SPOT.id}.json`, 'utf8')).toBe('the previous file');
  });

  it('writes no file that fails its check, and keeps the previous one', async () => {
    // a header with no method can't pass
    const { out, deps } = setup({ overpass: [ok] }, { settings: { ...SMALL, method: '' } });
    mkdirSync(out);
    writeFileSync(`${out}/${SPOT.id}.json`, 'the previous file');
    const result = await buildTours({ spots: [SPOT.id], out }, deps);
    expect(result.built).toEqual([]);
    expect(result.failed[0]!.reason).toMatch(/^the file didn't pass its check \(1 problems: meta\.method missing\)/);
    expect(result.failed[0]).not.toHaveProperty('cause');
    expect(readFileSync(`${out}/${SPOT.id}.json`, 'utf8')).toBe('the previous file');
    expect(readdirSync(out)).toEqual([`${SPOT.id}.json`]);
  });

  it('with --all, deletes the file of a spot that is no longer in the catalogue, and only a .json one', async () => {
    const { out, deps } = setup({ overpass: [ok] });
    mkdirSync(out);
    writeFileSync(`${out}/gone-spot.json`, '{}');
    writeFileSync(`${out}/notes.txt`, 'kept');
    const result = await buildTours({ spots: 'all', out }, deps);
    expect(result).toEqual({ built: [SPOT.id], failed: [], removed: ['gone-spot'] });
    expect(readdirSync(out).sort()).toEqual([`${SPOT.id}.json`, 'notes.txt']);
  });

  it('deletes nothing for a run of chosen spots', async () => {
    const { out, deps } = setup({ overpass: [ok] });
    mkdirSync(out);
    writeFileSync(`${out}/gone-spot.json`, '{}');
    const result = await buildTours({ spots: [SPOT.id], out }, deps);
    expect(result.removed).toEqual([]);
    expect(existsSync(`${out}/gone-spot.json`)).toBe(true);
  });

  it('one spot failing does not stop the others, nor make the run fail', async () => {
    const { out, deps } = setup({ overpass: [ok] });
    const result = await buildTours({ spots: ['not-a-spot', SPOT.id], out }, deps);
    expect(result).toEqual({ built: [SPOT.id], failed: [{ id: 'not-a-spot', reason: 'not in the catalogue' }], removed: [] });
    expect(exitCodeOf(result)).toBe(0);
  });

  it('refuses an id that is no file name, before building anything', async () => {
    const { out, deps, f } = setup({ overpass: [ok] });
    for (const id of ['../x', 'a/b', 'Upper', 'a--b', '-a', '', 'a b'])
      await expect(buildTours({ spots: [SPOT.id, id], out }, deps), id).rejects.toThrow(/isn't a spot id/);
    expect(f.asked).toEqual([]);
    expect(existsSync(out)).toBe(false);
  });
});

describe('parseArgs', () => {
  it('reads spots or --all, and the folders with their defaults', () => {
    // the files go to a git-ignored scratch folder: the workflow keeps them in R2, not in git (#353)
    expect(parseArgs(['--spot', 'a-b', '--spot', 'c'])).toEqual({ spots: ['a-b', 'c'], out: '.cache/tours-out', cache: '.cache/tours', result: null, retried: false });
    expect(parseArgs(['--all', '--out', 'o', '--cache', 'c', '--result', 'r.json'])).toEqual({ spots: 'all', out: 'o', cache: 'c', result: 'r.json', retried: false });
  });

  it('reads --retried, the workflow’s second go at a spot (#367)', () => {
    expect(parseArgs(['--spot', 'a', '--result', 'r.json', '--retried'])).toMatchObject({ spots: ['a'], result: 'r.json', retried: true });
  });

  it('refuses no spot, spots with --all, an unknown option and a bad id', () => {
    for (const args of [[], ['--all', '--spot', 'a'], ['--wat'], ['--spot', '../etc'], ['--spot'], ['--spot', 'a', '--out']]) expect(parseArgs(args), args.join(' ')).toHaveProperty('error');
  });
});

describe('checkIds', () => {
  it('lets lowercase words joined by hyphens through', () => {
    expect(checkIds(['pilsko', 'sniezka-lomniczka', 'a1-b2'])).toBeNull();
    expect(checkIds(['pilsko', 'Bad'])).toMatch(/"Bad"/);
  });
});
