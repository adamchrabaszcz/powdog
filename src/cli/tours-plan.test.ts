import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Spot } from '../core/spots.ts';
import { SPOT } from './tours.fixture.ts';
import { SPOT_TOURS_FIELDS, TOURS_INPUTS, existingIds, planManual, planPush } from './tours-plan.ts';

// Which spots the tours workflow builds (#337, ADR 0024, decision 8).

const spot = (id: string, over: Partial<Spot> = {}): Spot => ({ ...SPOT, id, name: id, ...over });
const before = [spot('aa'), spot('bb'), spot('cc')];
const same = { before, after: before, existing: ['aa', 'bb', 'cc'] };

describe('planPush', () => {
  it('builds every spot when anything the files are made from changed: the model, its query, the commands, settings, dog rules, shared core files', () => {
    for (const path of [
      'src/core/tours/loops.ts',
      'src/core/tours/osm-query.ts',
      'src/core/tours/tours-file.test.ts',
      'src/cli/tours-fetch.ts',
      'src/cli/tours-build.ts',
      'config/tours.json',
      'config/dog-rules.json',
      'src/core/avalanche-region.ts',
      'src/core/stations.ts',
    ])
      expect(planPush({ ...same, changed: ['README.md', path] }).build, path).toEqual(['aa', 'bb', 'cc']);
  });

  it('builds a spot the manifest names no build for, whatever changed (a failed first build, a dropped run, an unmerged pull request)', () => {
    expect(planPush({ ...same, changed: ['README.md'], existing: ['aa', 'cc'] }).build).toEqual(['bb']);
  });

  it('builds only the spots the catalogue added', () => {
    const after = [...before, spot('dd')];
    expect(planPush({ changed: ['config/spots.json'], before, after, existing: ['aa', 'bb', 'cc'] })).toEqual({ build: ['dd'], removed: [] });
  });

  it('builds only the spots whose point or avalanche region moved', () => {
    const after = [spot('aa', { lat: SPOT.lat + 0.01 }), spot('bb', { lon: SPOT.lon + 0.01 }), spot('cc', { avalanche: { feed: 'CZ', region: 'CZ-02' } }), spot('dd'), spot('ee')];
    const was = [spot('aa'), spot('bb'), spot('cc'), spot('dd'), spot('ee', { avalanche: null })];
    expect(planPush({ changed: ['config/spots.json'], before: was, after, existing: ['aa', 'bb', 'cc', 'dd', 'ee'] }).build).toEqual(['aa', 'bb', 'cc', 'ee']);
  });

  it('builds a spot whose top height, lifts or extra tops changed: its file is made from them too (#376)', () => {
    const top = { name: 'Top', lat: SPOT.lat + 0.01, lon: SPOT.lon };
    const was = [spot('aa'), spot('bb'), spot('cc', { tourTops: [top] }), spot('dd', { tourTops: [top] }), spot('ee')];
    const after = [spot('aa', { topElevationM: SPOT.topElevationM + 100 }), spot('bb', { lifts: !SPOT.lifts }), spot('cc', { tourTops: [top, { ...top, name: 'Other' }] }), spot('dd'), spot('ee', { tourTops: [top] })];
    expect(planPush({ changed: ['config/spots.json'], before: was, after, existing: ['aa', 'bb', 'cc', 'dd', 'ee'] }).build).toEqual(['aa', 'bb', 'cc', 'dd', 'ee']);
  });

  it('leaves alone a spot whose other fields changed, and a push that changed nothing it reads', () => {
    const after = [spot('aa', { name: 'Renamed', webcams: ['https://example.com/cam'] }), spot('bb'), spot('cc')];
    expect(planPush({ changed: ['config/spots.json'], before, after, existing: ['aa', 'bb', 'cc'] }).build).toEqual([]);
    expect(planPush({ ...same, changed: ['README.md', 'src/core/scoring/settings.ts', 'src/core/spots.ts', 'src/cli/tours-plan.ts'] }).build).toEqual([]);
  });

  it('builds nothing when only the manifest changed: merging a tours pull request is no input of the files (#353)', () => {
    expect(planPush({ ...same, changed: ['config/tours-builds.json', 'config/tours-builds.schema.json', 'src/core/tours-builds.ts', 'src/cli/tours-manifest.ts'] })).toEqual({ build: [], removed: [] });
  });

  it('lists the builds of spots that left the catalogue, and nothing for a spot with no build', () => {
    const after = [spot('aa'), spot('cc')];
    expect(planPush({ changed: ['config/spots.json'], before, after, existing: ['aa', 'bb', 'cc'] })).toEqual({ build: [], removed: ['bb'] });
    expect(planPush({ changed: ['config/spots.json'], before, after, existing: ['aa', 'cc'] }).removed).toEqual([]);
  });

  it('builds every spot when it can’t tell what changed, or there was no catalogue before', () => {
    expect(planPush({ ...same, changed: null }).build).toEqual(['aa', 'bb', 'cc']);
    expect(planPush({ changed: ['config/spots.json'], before: null, after: before, existing: [] }).build).toEqual(['aa', 'bb', 'cc']);
  });
});

describe('TOURS_INPUTS', () => {
  const ROOT = new URL('../../', import.meta.url);
  const read = (path: string) => readFileSync(new URL(path, ROOT), 'utf8');

  it('names every catalogue field the build passes the model, so a change to one rebuilds that spot (#376)', () => {
    const src = read('src/cli/tours-build.ts');
    const input = src.slice(src.indexOf('spot: { id: spot.id'), src.indexOf('...fetched'));
    const fields = new Set([...input.matchAll(/spot\.(\w+)/g)].map((m) => m[1]!).filter((f) => f !== 'id'));
    expect(fields.size).toBeGreaterThan(0);
    expect([...fields].sort()).toEqual([...SPOT_TOURS_FIELDS].sort());
  });

  it('holds every shared core file src/core/tours/ takes values from, so a change there rebuilds the files', () => {
    const dir = 'src/core/tours/';
    const shared = new Set<string>();
    for (const name of readdirSync(new URL(dir, ROOT).pathname)) {
      if (!name.endsWith('.ts') || name.endsWith('.test.ts')) continue;
      // value imports only (`import type …` changes no file), from outside the folder
      for (const m of read(dir + name).matchAll(/^import (?!type )[^;]*?from '(\.\.\/[^']+)'/gm)) {
        const target = new URL(m[1]!, new URL(dir + name, ROOT)).pathname.slice(ROOT.pathname.length);
        if (target.endsWith('.ts')) shared.add(target);
      }
    }
    expect(shared.size).toBeGreaterThan(0);
    for (const file of shared) expect(TOURS_INPUTS, file).toContain(file);
  });

  it('is what the tours workflow runs on after a push, with the catalogue', () => {
    const yml = read('.github/workflows/tours.yml');
    const paths = yml.slice(yml.indexOf('paths:'), yml.indexOf('workflow_dispatch:')).match(/^\s+- '?([^'\n]+)'?$/gm)!.map((l) => l.replace(/^\s+- '?|'?$/g, ''));
    expect(paths.sort()).toEqual(['config/spots.json', ...TOURS_INPUTS.map((p) => (p.endsWith('/') ? `${p}**` : p))].sort());
  });

  it('leaves out the loops’ names, which the tours pull request writes: merging it must not start another rebuild (#443)', () => {
    const yml = read('.github/workflows/tours.yml');
    const paths = yml.slice(yml.indexOf('paths:'), yml.indexOf('workflow_dispatch:'));
    for (const file of ['config/tours-names.json', 'config/tours-names.schema.json', 'src/core/tours-names.ts']) {
      expect(paths, file).not.toContain(file);
      expect(TOURS_INPUTS.some((a) => (a.endsWith('/') ? file.startsWith(a) : file === a)), file).toBe(false);
    }
    expect(planPush({ ...same, changed: ['config/tours-names.json', 'config/tours-builds.json'] })).toEqual({ build: [], removed: [] });
  });
});

describe('existingIds', () => {
  const build = { run: '1', key: 'builds/1/aa.json', bytes: 1, sha256: '0'.repeat(64), osmDate: '2026-12-20T08:00:00Z', loops: 0 };

  it('is the spots the manifest names a build for, never a name that is no spot id (#353)', () => {
    expect(existingIds({ spots: { aa: build, 'bb-cc': build, '../x': build } })).toEqual(['aa', 'bb-cc']);
  });

  it('is none for the empty manifest, the first run after #353: every spot is built', () => {
    expect(existingIds({ spots: {} })).toEqual([]);
    expect(planPush({ changed: ['README.md'], before, after: before, existing: existingIds({ spots: {} }) }).build).toEqual(['aa', 'bb', 'cc']);
  });
});

describe('planManual', () => {
  it('builds the spots given, in the catalogue’s order, or every spot when none is', () => {
    expect(planManual(['cc', 'aa'], before, [])).toEqual({ build: ['aa', 'cc'], removed: [] });
    expect(planManual([], before, ['bb', 'old-spot'])).toEqual({ build: ['aa', 'bb', 'cc'], removed: ['old-spot'] });
  });

  it('refuses an id that is no file name or not in the catalogue', () => {
    expect(planManual(['../x'], before, [])).toEqual({ error: '"../x" isn\'t a spot id (lowercase words joined by hyphens)' });
    expect(planManual(['zz'], before, [])).toEqual({ error: '"zz" isn\'t in the catalogue' });
  });
});
