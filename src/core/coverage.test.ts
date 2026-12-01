import { describe, expect, it } from 'vitest';
import { type Coverage, coverageLines, modelCoverage } from './coverage.ts';

// Known model gaps, once and explained (#98).

const times = ['2026-12-01T00:00Z', '2026-12-01T01:00Z', '2026-12-01T02:00Z'];
const names = { pilsko: 'Pilsko', skrzyczne: 'Skrzyczne', praded: 'Praděd', szrenica: 'Szrenica' };

describe('modelCoverage', () => {
  it('is nothing to say when the model has every hour', () => {
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [1, 2, 3] }, times)).toBeNull();
  });

  it('is the area when every variable is absent or empty', () => {
    expect(modelCoverage('pilsko', 'icon_d2', { snowfall: null, rain: [null, null, null] }, times)).toEqual({ spotId: 'pilsko', model: 'icon_d2', kind: 'area' });
  });

  it('is the range when every variable has the same unbroken stretch', () => {
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [null, 1, 2], rain: [null, 0, 0] }, times)).toEqual({
      spotId: 'praded', model: 'icon_d2', kind: 'range', from: times[1], to: times[2],
    });
  });

  it('is a problem, not coverage, for a gap in the middle, a missing variable or different stretches', () => {
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [1, null, 2] }, times)).toBeNull();
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [1, 2, 3], rain: null }, times)).toBeNull();
    expect(modelCoverage('praded', 'icon_d2', { snowfall: [1, 2, null], rain: [1, null, null] }, times)).toBeNull();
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
