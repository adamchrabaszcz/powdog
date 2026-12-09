import { describe, expect, it } from 'vitest';
import type { DaySnow as PlanDay } from './plan-ahead.ts';
import { withOverrides } from './scoring/index.ts';
import type { DaySnow } from './snowfall.ts';
import { type StormInput, forecastStorm, stormDays, storms } from './storms.ts';

// Storms (#196): whole snowfalls on a Snow card's strip, from Wed 9 Dec, the forecast's days 1–3 then plan ahead's.

const strip = { from: '2026-12-09', until: '2026-12-23' };
// Wed 9–Fri 11: ICON-D2 stops before Fri, so only ECMWF and GFS cover the whole storm.
const forecast: Record<string, DaySnow> = {
  '2026-12-09': { cm: 10, byModel: { ecmwf_ifs025: 8, icon_d2: 12, gfs_seamless: 9 } },
  '2026-12-10': { cm: 20.4, byModel: { ecmwf_ifs025: 18, icon_d2: 25, gfs_seamless: 20 } },
  '2026-12-11': { cm: 18, byModel: { ecmwf_ifs025: 17, gfs_seamless: 19 } },
};
const p = (cm: number): PlanDay => ({ cm, hi: cm * 2, chancePct: 50 });
// Plan ahead from Sat 12: 12–15 at 3+ cm, Wed 16 at 1, Thu 17 not read, Fri 18–Tue 22 at 3+, Wed 23 none.
const days: Record<string, PlanDay> = {
  '2026-12-12': p(8),
  '2026-12-13': p(6),
  '2026-12-14': p(4),
  '2026-12-15': p(5),
  '2026-12-16': p(1),
  '2026-12-18': p(4),
  '2026-12-19': p(6),
  '2026-12-20': p(3),
  '2026-12-21': p(5),
  '2026-12-22': p(4),
  '2026-12-23': p(0),
};
// Five runs a day: over 12–15 the runs bring 0, 12, 23, 32 and 50 cm.
const runs: Record<string, number[]> = {
  '2026-12-12': [0, 4, 8, 10, 20],
  '2026-12-13': [0, 3, 6, 9, 12],
  '2026-12-14': [0, 2, 4, 6, 8],
  '2026-12-15': [0, 3, 5, 7, 10],
  '2026-12-16': [0, 0, 1, 2, 3],
  '2026-12-18': [0, 2, 4, 6, 8],
  '2026-12-19': [0, 3, 6, 9, 12],
  '2026-12-20': [0, 1, 3, 5, 7],
  '2026-12-21': [0, 3, 5, 7, 10],
  '2026-12-22': [0, 2, 4, 6, 8],
  '2026-12-23': [0, 0, 0, 0, 0],
};
const spots = { forecast: 'szrenica', plan: 'snezka' };
const input = (over: Partial<StormInput> = {}): StormInput => ({ forecast, plan: { days, runs }, spots, ...strip, ...over });

describe('storms', () => {
  it('finds a storm in the forecast alone: each model’s total over the days it covers in full, still snowing without plan ahead', () => {
    expect(storms(input({ plan: undefined }))).toEqual([
      {
        from: '2026-12-09',
        until: '2026-12-11',
        forecastUntil: '2026-12-11',
        models: { ecmwf_ifs025: 43, gfs_seamless: 48 }, // ICON-D2 has no Fri
        forecastCm: 48,
        totalCm: 48,
        stillSnowing: true,
        spots: { forecast: 'szrenica' },
      },
    ]);
  });

  it('joins a storm running from the forecast into plan ahead: the runs summed over its plan days, low, likely, high and the chance of 20+', () => {
    const [joined] = storms(input());
    expect(joined).toEqual({
      from: '2026-12-09',
      until: '2026-12-15',
      forecastUntil: '2026-12-11',
      models: { ecmwf_ifs025: 43, gfs_seamless: 48 },
      forecastCm: 48,
      plan: { from: '2026-12-12', until: '2026-12-15', lo: 0, likely: 23, hi: 50, chancePct: 60, runs: 5 },
      totalCm: 71,
      stillSnowing: false,
      spots: { forecast: 'szrenica', plan: 'snezka' },
    });
  });

  it('shows every storm: a plan day under 3 cm ends one, a day without figures too', () => {
    const all = storms(input());
    expect(all.map((x) => [x.from, x.until, x.totalCm])).toEqual([
      ['2026-12-09', '2026-12-15', 71],
      ['2026-12-18', '2026-12-22', 22], // the runs over 18–22: 0, 11, 22, 33, 45
    ]);
    expect(all[1]).toMatchObject({ models: {}, forecastCm: 0, plan: { lo: 0, likely: 22, hi: 45, chancePct: 60 }, spots: { plan: 'snezka' }, stillSnowing: false });
    expect(all[1]).not.toHaveProperty('forecastUntil');
    // A gap: Sun 13 not read splits 12–15 in two.
    const { '2026-12-13': _, ...gap } = days;
    expect(storms(input({ forecast: {}, plan: { days: gap, runs } })).map((x) => [x.from, x.until])).toEqual([
      ['2026-12-12', '2026-12-12'],
      ['2026-12-14', '2026-12-15'],
      ['2026-12-18', '2026-12-22'],
    ]);
  });

  it('ends a forecast storm on a day under 1 cm, as the strip writes it', () => {
    const dry = { ...forecast, '2026-12-10': { cm: 0.4, byModel: {} } };
    expect(storms(input({ forecast: dry, plan: undefined })).map((x) => [x.from, x.until])).toEqual([
      ['2026-12-09', '2026-12-09'],
      ['2026-12-11', '2026-12-11'],
    ]);
  });

  it('adds up the days’ medians when plan ahead has no runs (carried from before #196), with no low, high or chance', () => {
    const [joined, later] = storms(input({ plan: { days } }));
    expect(joined!.plan).toEqual({ from: '2026-12-12', until: '2026-12-15', likely: 23 });
    expect(joined!.totalCm).toBe(71);
    expect(later!.plan).toEqual({ from: '2026-12-18', until: '2026-12-22', likely: 22 });
  });

  it('reads its bars from the settings', () => {
    const s = withOverrides({ snowStorm: { forecastDayMinCm: 15, planDayMinCm: 1 } });
    expect(storms(input(), s).map((x) => [x.from, x.until])).toEqual([
      ['2026-12-10', '2026-12-16'], // Wed 9's 10 cm is under 15; Wed 16's 1 cm now counts
      ['2026-12-18', '2026-12-22'],
    ]);
  });

  it('keeps to the strip’s days', () => {
    expect(storms(input({ from: '2026-12-10', until: '2026-12-13' })).map((x) => [x.from, x.until])).toEqual([['2026-12-10', '2026-12-13']]);
  });
});

describe('forecastStorm: the heads-up’s storm around its 48 h', () => {
  it('reaches out from the snowiest day to the days around it at 1+ cm, the models covering all of them', () => {
    expect(forecastStorm(forecast, { from: '2026-12-10', until: '2026-12-11' })).toEqual({
      from: '2026-12-09',
      until: '2026-12-11',
      cm: 48.4,
      lo: 43,
      hi: 48,
      byModel: { ecmwf_ifs025: 43, gfs_seamless: 48 },
      stillSnowing: true, // Fri 11 is the forecast's last day
    });
  });

  it('stops at a day under 1 cm or a missing day, and isn’t still snowing when the last day is dry', () => {
    const later = { ...forecast, '2026-12-09': { cm: 0.3, byModel: {} }, '2026-12-12': { cm: 0, byModel: {} } };
    expect(forecastStorm(later, { from: '2026-12-10', until: '2026-12-11' })).toMatchObject({ from: '2026-12-10', until: '2026-12-11', stillSnowing: false });
    const { '2026-12-10': _, ...gap } = forecast;
    expect(forecastStorm(gap, { from: '2026-12-11', until: '2026-12-11' })).toMatchObject({ from: '2026-12-11', until: '2026-12-11' });
  });
});

describe('stormDays', () => {
  it('names the days without the month, one day alone', () => {
    expect(stormDays({ from: '2026-12-09', until: '2026-12-15' })).toBe('Wed 9–Tue 15');
    expect(stormDays({ from: '2026-12-09', until: '2026-12-09' })).toBe('Wed 9');
    expect(stormDays({ from: '2026-12-31', until: '2027-01-02' })).toBe('Thu 31 Dec–Sat 2');
  });
});
