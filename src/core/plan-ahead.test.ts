import { describe, expect, it } from 'vitest';
import type { EnsembleSeries } from './open-meteo.ts';
import { planAheadLines } from './picks/report.ts';
import { planAheadAlerts, snowByRunAndDay, snowDays, snowRuns, snowWindows } from './plan-ahead.ts';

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

  it('counts rain as no snow from +1 °C, snow below it, as our split does (#143 review, #243)', () => {
    expect(snowByRunAndDay(ensemble('praded', ['2026-12-12'], 51, 1, 2))['2026-12-12']![0]).toBe(0);
    expect(snowByRunAndDay(ensemble('praded', ['2026-12-12'], 51, 1, 1))['2026-12-12']![0]).toBe(0);
    expect(snowByRunAndDay(ensemble('praded', ['2026-12-12'], 51, 1, 0))['2026-12-12']![0]).toBeGreaterThan(0);
  });

  it('counts negative precipitation as no snow, so no run’s day is below 0 (#210)', () => {
    // The ensemble now and then reports a little below 0 mm; the Worker refuses a run below 0 cm.
    expect(snowByRunAndDay(ensemble('praded', ['2026-12-12'], 51, -0.1))['2026-12-12']![0]).toBe(0);
    const mixed = ensemble('praded', ['2026-12-12'], 51);
    mixed.members.precipitation![0]![times.findIndex((_, i) => dateOf(i) === '2026-12-12')] = -1; // one hour of 24
    expect(snowByRunAndDay(mixed)['2026-12-12']![0]).toBeCloseTo(23 * 1.25);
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

describe('snowDays: every spot’s snow per day, for the phone page’s strip (#178)', () => {
  it('gives each day from day 4 its median, the snowier runs’ cm and the chance of a day’s worth', () => {
    // 33 of 51 runs snow 30 cm on Sat 12 (1 mm an hour at −6 °C); 20 of 51 on Sun 13.
    const days = snowDays([ensemble('praded', ['2026-12-12'], 33), ensemble('szrenica', ['2026-12-13'], 20)], NOW);
    expect(days.praded!['2026-12-12']).toEqual({ cm: 30, hi: 30, chancePct: 65 });
    expect(days.szrenica!['2026-12-13']).toEqual({ cm: 0, hi: 30, chancePct: 39 }); // most runs dry, the snowier ones 30
    expect(days.praded!['2026-12-11']).toEqual({ cm: 0, hi: 0, chancePct: 0 });
  });

  it('starts at day 4 and leaves out a day the ensemble doesn’t fully cover', () => {
    const dates = Object.keys(snowDays([ensemble('praded', ['2026-12-12'], 51)], NOW).praded!);
    expect(dates[0]).toBe('2026-12-08'); // Sat 5 is day 1
    expect(dates.at(-1)).toBe('2026-12-19'); // the fixture's last whole local day
    // A day missing an hour is left out.
    const gap = ensemble('praded', ['2026-12-12'], 51);
    gap.members.precipitation![0]![200] = null as unknown as number;
    expect(Object.keys(snowDays([gap], NOW).praded!)).not.toContain(dateOf(200));
  });

  it('counts a day’s worth from planAhead.dayMinCm', () => {
    // 0.3 mm an hour at −6 °C: 9 cm a day, just under the 10 cm bar.
    expect(snowDays([ensemble('praded', ['2026-12-12'], 51, 0.3)], NOW).praded!['2026-12-12']!.chancePct).toBe(0);
    expect(snowDays([ensemble('praded', ['2026-12-12'], 51, 0.4)], NOW).praded!['2026-12-12']!.chancePct).toBe(100);
  });
});

describe('snowRuns: each run’s cm per day, for the storms (#196)', () => {
  it('keeps every run’s cm per spot and day, as whole cm, for the same days as snowDays', () => {
    // 0.3 mm an hour at −6 °C: 9 cm a day in 20 of 51 runs on Sat 12.
    const e = [ensemble('praded', ['2026-12-12'], 20, 0.3), ensemble('szrenica', ['2026-12-13'], 51)];
    const runs = snowRuns(e, NOW);
    expect(runs.praded!['2026-12-12']).toEqual([...Array<number>(20).fill(9), ...Array<number>(31).fill(0)]);
    expect(runs.szrenica!['2026-12-13']).toEqual(Array<number>(51).fill(30));
    expect(Object.keys(runs.praded!)).toEqual(Object.keys(snowDays(e, NOW).praded!));
    expect(Object.values(runs.praded!).flat().every(Number.isInteger)).toBe(true);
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

describe('planAheadAlerts: the phone heads-up (#146)', () => {
  const RUN = '2026-12-05T10:07:00.000Z';
  const now = Date.parse(RUN) + 60_000;
  const names = { spindl: 'Špindlerův Mlýn', praded: 'Praděd', kitz: 'Kitzsteinhorn' };
  const w = (range: string, spotId: string, chancePct: number, from = '2026-12-09', until = '2026-12-10') => ({ range, spotId, from, until, chancePct, lo: 10, hi: 33, runs: 51 });
  const plan = (...windows: ReturnType<typeof w>[]) => ({ at: RUN, windows });
  const run = (p: ReturnType<typeof plan>, sent = {}, at = now) => planAheadAlerts(p, RUN, names, sent, at);

  it('tells a window from 60%, worded as a chance with its source, and remembers it', () => {
    const { alerts } = run(plan(w('Krkonoše', 'spindl', 57), w('Jeseníky', 'praded', 62)));
    expect(alerts).toEqual([
      {
        range: 'Jeseníky',
        sent: { until: '2026-12-10', chancePct: 62, again: false },
        title: '📅 Jeseníky: 62% of 20+ cm Wed–Thu',
        message:
          "Likely snow in 4–5 days: 62% of ECMWF's 51 runs bring 20+ cm at Praděd, Wed 9–Thu 10 Dec (most runs 10–33 cm).\n" +
          "A coarse outlook: chances and timing. The ❄ heads-up follows when it's 3 days out.",
      },
    ]);
  });

  it('tells a snowfall once: a window that overlaps or follows the one told is the same, and its end moves on', () => {
    const sent = { Jeseníky: { until: '2026-12-10', chancePct: 62, again: false } };
    const later = run(plan(w('Jeseníky', 'praded', 70, '2026-12-11', '2026-12-12')), sent);
    expect(later.alerts).toEqual([]);
    expect(later.remember.Jeseníky!.until).toBe('2026-12-12');
    // Two days after the end told: a new snowfall.
    expect(run(plan(w('Jeseníky', 'praded', 70, '2026-12-12', '2026-12-13')), sent).alerts).toHaveLength(1);
  });

  it('tells it once more when it becomes very likely, then never again', () => {
    const sent = { Jeseníky: { until: '2026-12-10', chancePct: 62, again: false } };
    const [rise] = run(plan(w('Jeseníky', 'praded', 84)), sent).alerts;
    expect(rise!.title).toBe('📅 Jeseníky: now 84% of 20+ cm Wed–Thu');
    expect(rise!.message).toMatch(/^Now very likely in 4–5 days: 84%/);
    expect(rise!.sent.again).toBe(true);
    expect(run(plan(w('Jeseníky', 'praded', 95)), { Jeseníky: rise!.sent }).alerts).toEqual([]);
    // Told first at 85%: no "very likely" later, it was never below the bar.
    expect(run(plan(w('Jeseníky', 'praded', 95)), { Jeseníky: { until: '2026-12-10', chancePct: 85, again: false } }).alerts).toEqual([]);
  });

  it('sends at most 2 a run, the likeliest first', () => {
    const { alerts } = run(plan(w('Hohe Tauern', 'kitz', 90), w('Jeseníky', 'praded', 80), w('Krkonoše', 'spindl', 70)));
    expect(alerts.map((a) => a.range)).toEqual(['Hohe Tauern', 'Jeseníky']);
  });

  it('only from the run that read the ensemble, never from one carried to a later run', () => {
    const p = plan(w('Jeseníky', 'praded', 90));
    expect(planAheadAlerts(p, '2026-12-05T16:07:00.000Z', names, {}, now).alerts).toEqual([]);
    expect(planAheadAlerts(undefined, RUN, names, {}, now).alerts).toEqual([]);
  });

  it('forgets a snowfall once it’s over', () => {
    const sent = { Jeseníky: { until: '2026-12-04', chancePct: 62, again: false }, Krkonoše: { until: '2026-12-10', chancePct: 70, again: false } };
    expect(Object.keys(run(plan(), sent).remember)).toEqual(['Krkonoše']);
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
