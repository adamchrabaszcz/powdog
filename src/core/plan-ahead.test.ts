import { describe, expect, it } from 'vitest';
import type { EnsembleSeries } from './open-meteo.ts';
import { planAheadLines } from './picks/report.ts';
import { snowByRunAndDay, snowWindows } from './plan-ahead.ts';

// Plan ahead (#6, #142): made-up ensemble runs, 51 of them, the chance counted per range.

// Sat 5 Dec 2026, noon in Warsaw; 15 days of UTC hours from midnight UTC (01:00 local).
const NOW = Date.parse('2026-12-05T11:00:00Z');
const HOURS = 15 * 24;
const times = Array.from({ length: HOURS }, (_, i) => new Date(Date.UTC(2026, 11, 5, i)).toISOString());
/** Local (UTC+1) date of hour i. */
const dateOf = (i: number) => new Date(Date.UTC(2026, 11, 5, i + 1)).toISOString().slice(0, 10);

/**
 * 51 runs; `snowyRuns` of them snow `mmPerHour` at −6 °C (density 80: 1.25 cm per mm) on the given
 * local dates, the rest stay dry.
 */
function ensemble(id: string, dates: string[], snowyRuns: number, mmPerHour = 1, tempC = -6): EnsembleSeries {
  const run = (snowy: boolean) => times.map((_, i) => (snowy && dates.includes(dateOf(i)) ? mmPerHour : 0));
  return {
    id,
    times,
    members: {
      precipitation: Array.from({ length: 51 }, (_, r) => run(r < snowyRuns)),
      temperature_2m: Array.from({ length: 51 }, () => times.map(() => tempC)),
    },
  };
}

const ranges = { praded: 'Jeseníky', ramzova: 'Jeseníky', szrenica: 'Karkonosze' };

describe('snowByRunAndDay', () => {
  it('turns each run’s cold precipitation into cm with our density, per local day', () => {
    const byDay = snowByRunAndDay(ensemble('praded', ['2026-12-12'], 51));
    expect(byDay['2026-12-12']![0]).toBeCloseTo(24 * 1.25); // 24 h of 1 mm at −6 °C
    expect(byDay['2026-12-11']![0]).toBe(0);
  });

  it('counts rain as no snow, at 0 °C too, as our split does (#143 review)', () => {
    expect(snowByRunAndDay(ensemble('praded', ['2026-12-12'], 51, 1, 2))['2026-12-12']![0]).toBe(0);
    expect(snowByRunAndDay(ensemble('praded', ['2026-12-12'], 51, 1, 0))['2026-12-12']![0]).toBe(0);
  });

  it('counts the 23-hour day when the clocks change (#143 review)', () => {
    // Sat 27 – Mon 29 Mar 2027 in UTC; local Sun 28 Mar runs 00:00–23:00 in 23 hours.
    const spring = Array.from({ length: 72 }, (_, i) => new Date(Date.UTC(2027, 2, 27, i)).toISOString());
    const e: EnsembleSeries = {
      id: 'praded',
      times: spring,
      members: { precipitation: Array.from({ length: 51 }, () => spring.map(() => 1)), temperature_2m: Array.from({ length: 51 }, () => spring.map(() => -6)) },
    };
    expect(snowByRunAndDay(e)['2027-03-28']![0]).toBeCloseTo(23 * 1.25);
  });

  it('leaves out a day some run doesn’t cover in full: the first and the last, cut by UTC', () => {
    const byDay = snowByRunAndDay(ensemble('praded', [], 51));
    expect(byDay['2026-12-05']).toBeUndefined(); // starts 01:00 local
    expect(byDay['2026-12-06']).toHaveLength(51);
    const ends = ensemble('praded', [], 51);
    ends.members.precipitation![7]![HOURS - 30] = null;
    expect(snowByRunAndDay(ends)['2026-12-18']).toBeUndefined();
  });
});

describe('snowWindows', () => {
  it('gives the chance as the share of runs with 20+ cm over two days: 33 of 51 is 65%', () => {
    const [w] = snowWindows([ensemble('praded', ['2026-12-12', '2026-12-13'], 33)], ranges, NOW);
    expect(w).toMatchObject({ range: 'Jeseníky', spotId: 'praded', from: '2026-12-12', until: '2026-12-13', chancePct: 65, runs: 51 });
    expect([w!.lo, w!.hi]).toEqual([0, 60]); // the middle 80% of runs: dry to 2 × 30 cm
  });

  it('shows nothing under 40%', () => {
    expect(snowWindows([ensemble('praded', ['2026-12-12'], 20)], ranges, NOW)).toEqual([]); // 39%
    expect(snowWindows([ensemble('praded', ['2026-12-12'], 21)], ranges, NOW)).toHaveLength(1); // 41%
  });

  it('leaves out days 1–3: the daily forecast covers them', () => {
    expect(snowWindows([ensemble('praded', ['2026-12-06', '2026-12-07'], 51)], ranges, NOW)).toEqual([]);
    expect(snowWindows([ensemble('praded', ['2026-12-08'], 51)], ranges, NOW)[0]?.from).toBe('2026-12-08'); // day 4
  });

  it('keeps one window per range, its likeliest spot, and the likeliest range first', () => {
    const windows = snowWindows(
      [ensemble('praded', ['2026-12-12'], 30), ensemble('ramzova', ['2026-12-14'], 45), ensemble('szrenica', ['2026-12-10'], 51)],
      ranges,
      NOW,
    );
    expect(windows.map((w) => [w.range, w.spotId, w.chancePct])).toEqual([
      ['Karkonosze', 'szrenica', 100],
      ['Jeseníky', 'ramzova', 88],
    ]);
  });

  it('never joins the days around one left out for missing data (#143 review)', () => {
    const gap = ensemble('praded', ['2026-12-10', '2026-12-12'], 51, 0.5); // 15 cm on each of the two days
    const fri11 = times.findIndex((_, i) => dateOf(i) === '2026-12-11');
    gap.members.precipitation![7]![fri11 + 5] = null; // one hour of one run: Fri 11 Dec drops out
    expect(snowByRunAndDay(gap)['2026-12-11']).toBeUndefined();
    expect(snowWindows([gap], ranges, NOW)).toEqual([]); // not "Thu 10–Sat 12: 100% of 30 cm"
  });

  it('ignores a spot without a range', () => {
    expect(snowWindows([ensemble('nowhere', ['2026-12-12'], 51)], ranges, NOW)).toEqual([]);
  });
});

describe('planAheadLines: the PLAN AHEAD section of npm run picks', () => {
  const w = { range: 'Jeseníky', spotId: 'praded', from: '2026-12-12', until: '2026-12-13', chancePct: 65, lo: 10, hi: 35, runs: 51 };
  const names = { praded: 'Praděd' };

  it('says what it is, then one line per range with the chance, the bar, the spot and the runs’ range', () => {
    const [head, line] = planAheadLines([w], names);
    // Days 4–14: the ensemble's 15th day ends at 12:00 UTC (#143 review).
    expect(head).toMatch(/^PLAN AHEAD · days 4–14 · ECMWF ensemble, a coarse outlook/);
    expect(line).toBe('  Jeseníky · Sat 12–Sun 13 Dec: 65% chance of 20+ cm at Praděd (most runs 10–35 cm, of 51)');
  });

  it('names both months across a month’s end', () => {
    expect(planAheadLines([{ ...w, from: '2026-12-31', until: '2027-01-01' }], names)[1]).toMatch(/Thu 31 Dec–Fri 1 Jan:/);
  });

  it('says when nothing is likely, and when the ensemble couldn’t be read', () => {
    expect(planAheadLines([], names)[1]).toBe('  nothing likely: no range has a 40%+ chance of 20+ cm in two days');
    expect(planAheadLines(null, names)[1]).toMatch(/couldn’t be read/);
  });
});
