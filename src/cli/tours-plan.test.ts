import { describe, expect, it } from 'vitest';
import type { Spot } from '../core/spots.ts';
import { SPOT } from './tours.fixture.ts';
import { planManual, planPush } from './tours-plan.ts';

// Which spots the tours workflow builds (#337, ADR 0024, decision 8).

const spot = (id: string, over: Partial<Spot> = {}): Spot => ({ ...SPOT, id, name: id, ...over });
const before = [spot('aa'), spot('bb'), spot('cc')];
const same = { before, after: before, existing: ['aa', 'bb', 'cc'] };

describe('planPush', () => {
  it('builds every spot when the model, its settings or the dog rules changed', () => {
    for (const path of ['src/core/tours/loops.ts', 'src/core/tours/tours-file.test.ts', 'config/tours.json', 'config/dog-rules.json'])
      expect(planPush({ ...same, changed: ['README.md', path] }).build, path).toEqual(['aa', 'bb', 'cc']);
  });

  it('builds only the spots the catalogue added', () => {
    const after = [...before, spot('dd')];
    expect(planPush({ changed: ['config/spots.json'], before, after, existing: ['aa', 'bb', 'cc'] })).toEqual({ build: ['dd'], removed: [] });
  });

  it('builds only the spots whose point or avalanche region moved', () => {
    const after = [spot('aa', { lat: SPOT.lat + 0.01 }), spot('bb', { lon: SPOT.lon + 0.01 }), spot('cc', { avalanche: { feed: 'CZ', region: 'CZ-02' } }), spot('dd'), spot('ee')];
    const was = [spot('aa'), spot('bb'), spot('cc'), spot('dd'), spot('ee', { avalanche: null })];
    expect(planPush({ changed: ['config/spots.json'], before: was, after, existing: [] }).build).toEqual(['aa', 'bb', 'cc', 'ee']);
  });

  it('leaves alone a spot whose other fields changed, and a push that changed nothing it reads', () => {
    const after = [spot('aa', { name: 'Renamed', topElevationM: 1800 }), spot('bb'), spot('cc')];
    expect(planPush({ changed: ['config/spots.json'], before, after, existing: ['aa', 'bb', 'cc'] }).build).toEqual([]);
    expect(planPush({ ...same, changed: ['README.md', 'src/core/scoring.ts', 'src/cli/tours-build.ts'] }).build).toEqual([]);
  });

  it('lists the files of spots that left the catalogue, and nothing for a spot with no file', () => {
    const after = [spot('aa'), spot('cc')];
    expect(planPush({ changed: ['config/spots.json'], before, after, existing: ['aa', 'bb', 'cc'] })).toEqual({ build: [], removed: ['bb'] });
    expect(planPush({ changed: ['config/spots.json'], before, after, existing: ['aa', 'cc'] }).removed).toEqual([]);
  });

  it('builds every spot when it can’t tell what changed, or there was no catalogue before', () => {
    expect(planPush({ ...same, changed: null }).build).toEqual(['aa', 'bb', 'cc']);
    expect(planPush({ changed: ['config/spots.json'], before: null, after: before, existing: [] }).build).toEqual(['aa', 'bb', 'cc']);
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
