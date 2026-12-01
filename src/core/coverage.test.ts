import { describe, expect, it } from 'vitest';
import catalogue from '../../config/spots.json' with { type: 'json' };
import { type Coverage, EXPECTED_GAPS, type ExpectedGaps, coverageLines, modelCoverage } from './coverage.ts';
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

describe('config/models.json', () => {
  const ids = new Set((catalogue as { spots: { id: string }[] }).spots.map((s) => s.id));

  it('lists only known models and spots, and a sensible forecast end', () => {
    for (const [model, gap] of Object.entries(EXPECTED_GAPS)) {
      expect(Object.keys(MODEL_LABELS)).toContain(model);
      expect(gap!.notAt.filter((id) => !ids.has(id))).toEqual([]);
      if (gap!.forecastEndsHours) expect(gap!.forecastEndsHours.min).toBeLessThan(gap!.forecastEndsHours.max);
    }
  });

  it('expects gaps only from ICON-D2, the regional short-range model; the global ones must have every hour', () => {
    expect(Object.keys(EXPECTED_GAPS)).toEqual(['icon_d2']);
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
});
