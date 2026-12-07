import { describe, expect, it } from 'vitest';
import catalogue from '../../config/spots.json' with { type: 'json' };
import { type Coverage, EXPECTED_GAPS, type ExpectedGaps, coverageLines, modelCoverage, modelGaps } from './coverage.ts';
import { MODEL_LABELS } from './open-meteo.ts';

// Known model gaps, once and explained (#98); only what config/models.json lists (#103 review).

const times = ['2026-12-01T00:00Z', '2026-12-01T01:00Z', '2026-12-01T02:00Z'];
const names = { pilsko: 'Pilsko', skrzyczne: 'Skrzyczne', praded: 'Praděd', szrenica: 'Szrenica' };
// Made up: ICON-D2 doesn't reach Pilsko, may start up to a day late, and its forecast ends 1–2 h after the run.
const expected: ExpectedGaps = { icon_d2: { notAt: ['pilsko'], pastStartsWithinDays: 1, forecastEndsHours: { min: 1, max: 2 } } };
const opts = { now: '2026-11-30T23:30Z', expected };

describe('modelCoverage', () => {
  it('is nothing to say when the model has every hour', () => {
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [1, 2, 3] }, times, opts)).toBeNull();
  });

  it('is the area when every variable is absent or empty at a spot the model is listed as not covering', () => {
    expect(modelCoverage('pilsko', 'icon_d2', { snowfall: null, rain: [null, null, null] }, times, opts)).toEqual({ spotId: 'pilsko', model: 'icon_d2', kind: 'area' });
  });

  it('is a problem when the model is missing at a spot it covers, or isn’t listed at all', () => {
    expect(modelCoverage('praded', 'icon_d2', { snowfall: null }, times, opts)).toBeNull();
    expect(modelCoverage('pilsko', 'gfs_seamless', { snowfall: null }, times, opts)).toBeNull();
  });

  it('is the range for a late start, when the model may start that late', () => {
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [null, 1, 2], rain: [null, 0, 0] }, times, opts)).toEqual({
      spotId: 'praded', model: 'icon_d2', kind: 'range', from: times[1], to: times[2],
    });
    // Not listed as starting late at all: a problem.
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [null, 1, 2] }, times, { ...opts, expected: { icon_d2: { notAt: [] } } })).toBeNull();
  });

  it('is a problem when the past shrinks beyond what the model is known for (#103 review)', () => {
    const days = ['2026-11-28T00:00Z', '2026-11-29T00:00Z', '2026-11-30T00:00Z', '2026-12-01T00:00Z'];
    const within = { ...opts, expected: { icon_d2: { notAt: [], pastStartsWithinDays: 2 } } };
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [null, null, 1, 2] }, days, within)).toMatchObject({ kind: 'range' }); // 2 days late
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [null, null, null, 2] }, days, within)).toBeNull(); // 3 days late
  });

  it('is the range for an early end only where the model’s forecast normally ends, after the run', () => {
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [1, 2, null] }, times, opts)).toMatchObject({ kind: 'range', to: times[1] }); // 1.5 h
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [1, null, null] }, times, opts)).toBeNull(); // 0.5 h: cut short
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [1, 2, null] }, times, { expected })).toBeNull(); // no run time
  });

  it('is a problem, not coverage, for a gap in the middle, a missing variable or different stretches', () => {
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [1, null, 2] }, times, opts)).toBeNull();
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [1, 2, 3], rain: null }, times, opts)).toBeNull();
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [1, 2, null], rain: [1, null, null] }, times, opts)).toBeNull();
  });
});

describe('modelGaps: variables a model never has (#104)', () => {
  const dmi: ExpectedGaps = { dmi_harmonie_arome_europe: { notAt: [], neverHas: ['snow_depth'] } };

  it('records the missing variable once as coverage, and no problem for it', () => {
    const r = modelGaps('praded', 'dmi_harmonie_arome_europe', { snowfall: [1, 2, 3], snow_depth: null }, times, { ...opts, expected: dmi });
    expect(r.coverage).toEqual([{ spotId: 'praded', model: 'dmi_harmonie_arome_europe', kind: 'variables', variables: ['snow_depth'] }]);
    expect(r.explained).toEqual(['snow_depth']);
  });

  it('still judges the other variables: a gap in them stays a problem', () => {
    const r = modelGaps('praded', 'dmi_harmonie_arome_europe', { snowfall: [1, null, 3], snow_depth: null }, times, { ...opts, expected: dmi });
    expect(r.explained).toEqual(['snow_depth']);
  });

  it('says nothing when the variable is there after all', () => {
    expect(modelGaps('praded', 'dmi_harmonie_arome_europe', { snowfall: [1, 2, 3], snow_depth: [0.1, 0.1, 0.1] }, times, { ...opts, expected: dmi }).coverage).toEqual([]);
  });

  it('words it once for every spot', () => {
    const c = (spotId: string): Coverage => ({ spotId, model: 'dmi_harmonie_arome_europe', kind: 'variables', variables: ['snow_depth'] });
    expect(coverageLines([c('praded'), c('szrenica')], names, 'Europe/Warsaw')).toEqual(["DMI HARMONIE has no snow depth (2 spots); the other models' are used"]);
  });
});

describe('config/models.json', () => {
  const ids = new Set((catalogue as { spots: { id: string }[] }).spots.map((s) => s.id));

  it('lists only known models and spots, and a sensible forecast end', () => {
    for (const [model, gap] of Object.entries(EXPECTED_GAPS)) {
      expect(Object.keys(MODEL_LABELS)).toContain(model);
      expect(gap!.notAt.filter((id) => !ids.has(id))).toEqual([]);
      if (gap!.forecastEndsHours) expect(gap!.forecastEndsHours.min).toBeLessThan(gap!.forecastEndsHours.max);
    }
  });

  it('expects gaps only from the regional models; the global ones must have every hour', () => {
    expect(Object.keys(EXPECTED_GAPS)).toEqual(['ecmwf_ifs', 'icon_d2', 'icon_d2_eps', 'icon_eu', 'dmi_harmonie_arome_europe', 'knmi_harmonie_arome_europe']);
    // ICON-D2's ensemble covers the same area as ICON-D2 (measured 7 Dec, #102).
    expect(EXPECTED_GAPS.icon_d2_eps).toEqual({ notAt: EXPECTED_GAPS.icon_d2!.notAt });
    // ICON-EU covers every spot and the whole forecast asked for; only its past starts later (#114).
    expect(EXPECTED_GAPS.icon_eu).toEqual({ notAt: [], pastStartsWithinDays: 7 });
    // ECMWF has every hour everywhere; Open-Meteo just never sends its freezing level (#122).
    expect(EXPECTED_GAPS.ecmwf_ifs).toEqual({ notAt: [], neverHas: ['freezing_level_height'] });
    expect(EXPECTED_GAPS.gfs_seamless).toBeUndefined();
  });
});

describe('coverageLines', () => {
  const area = (spotId: string): Coverage => ({ spotId, model: 'icon_d2', kind: 'area' });
  const range = (spotId: string): Coverage => ({ spotId, model: 'icon_d2', kind: 'range', from: '2026-10-05T07:00Z', to: '2026-12-03T19:00Z' });

  it('names the spots a model doesn’t cover, once, and says what is used instead', () => {
    expect(coverageLines([area('pilsko'), area('skrzyczne')], names, 'Europe/Warsaw')).toEqual([
      "ICON-D2 doesn't cover Pilsko, Skrzyczne (outside its area); the other models are used there",
    ]);
  });

  it('gives a shared range once, in Warsaw time, with how many spots', () => {
    expect(coverageLines([range('praded'), range('szrenica')], names, 'Europe/Warsaw')).toEqual([
      'ICON-D2 has data from Mon 5 Oct 09:00 to Thu 3 Dec 20:00 (Warsaw time) for 2 spots; outside that the other models are used',
    ]);
  });

  it('names a single spot instead of counting it, and keeps different ranges apart', () => {
    const other: Coverage = { spotId: 'szrenica', model: 'icon_d2', kind: 'range', from: '2026-10-06T00:00Z', to: '2026-12-03T19:00Z' };
    const lines = coverageLines([range('praded'), other, area('pilsko')], names, 'Europe/Warsaw');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/for Praděd;/);
  });

  it('is empty when there is nothing to say', () => {
    expect(coverageLines([], names, 'Europe/Warsaw')).toEqual([]);
  });

  it('leaves out a kind or model it doesn’t know, never guessing a range: a newer Worker, an older menu bar (#108 review)', () => {
    const future = [{ spotId: 'praded', model: 'icon_d2', kind: 'someday', what: 'new' }, area('pilsko')] as unknown as Coverage[];
    expect(() => coverageLines(future, names, 'Europe/Warsaw')).not.toThrow();
    expect(coverageLines(future, names, 'Europe/Warsaw')).toEqual([expect.stringMatching(/^ICON-D2 doesn't cover Pilsko/)]);
    const newModel = [{ spotId: 'pilsko', model: 'next_model', kind: 'area' }] as unknown as Coverage[];
    expect(coverageLines(newModel, names, 'Europe/Warsaw')).toEqual(["next_model doesn't cover Pilsko (outside its area); the other models are used there"]);
  });
});
