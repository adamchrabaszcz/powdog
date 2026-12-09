import { describe, expect, it } from 'vitest';
import { DEFAULT_SCORING, type Mode, type Score, withOverrides } from './scoring/index.ts';
import type { DayPicks, LatestView } from './serve.ts';
import { snowAlerts, upcomingSnowfalls } from './snow-alerts.ts';
import type { SnowSummary } from './snowfall.ts';

// The snowfall heads-up (#84): a big snowfall for a range, told once (plus one update), with the picks after it.

const NOW = Date.parse('2026-12-03T09:00:00Z'); // Thu
const pick = (spotId: string, value: number, mode: Mode, date: string): Score => ({
  spotId,
  date,
  mode,
  score: value,
  excluded: false,
  scoreIfAllowed: null,
  failedRules: 0,
  facts: 0,
  notes: 1,
  confidence: 'high',
  confidenceWhy: null,
  avalancheLevel: 'unknown',
  reasons: ['avalanche level not available: check the bulletin before going'],
});
const day = (date: string, picks: Score[]): DayPicks => ({ date, picks, nearMisses: [], best: picks[0]?.spotId ?? null });
const view = (over: Partial<LatestView> = {}): LatestView => ({
  runAt: '2026-12-03T04:17:00.000Z',
  ageHours: 4.7,
  outOfDate: false,
  spotNames: { czarna: 'Czarna Góra', snieznik: 'Śnieżnik', praded: 'Praděd' },
  problems: [],
  homeBase: true,
  modes: {
    lift: [],
    splitboard: [day('2026-12-05', [pick('snieznik', 66, 'splitboard', '2026-12-05')])],
    dog: [day('2026-12-05', [pick('czarna', 74, 'dog', '2026-12-05')])],
    piste: [],
  },
  ...over,
});
const rangeOf = { czarna: 'Masyw Śnieżnika', snieznik: 'Masyw Śnieżnika', praded: 'Jeseníky' };
const snow = (thu: number, fri: number, spread = 5): SnowSummary => ({
  czarna: {
    '2026-12-03': { cm: thu, byModel: { ecmwf_ifs025: thu - spread, icon_d2: thu + spread } },
    '2026-12-04': { cm: fri, byModel: { ecmwf_ifs025: fri - spread, icon_d2: fri + spread } },
  },
  snieznik: { '2026-12-03': { cm: 1, byModel: {} }, '2026-12-04': { cm: 1, byModel: {} } },
  praded: { '2026-12-03': { cm: 2, byModel: {} }, '2026-12-04': { cm: 3, byModel: {} } },
});

describe('snowAlerts', () => {
  it('tells a range about a big snowfall: how much, the models’ range, when, then the best pick after it', () => {
    const [a, ...rest] = snowAlerts(snow(11, 13), rangeOf, view(), {}, NOW).alerts;
    expect(rest).toEqual([]); // Jeseníky's 5 cm is below the bar
    // Fri is the forecast's last day: still snowing then, so "+" (#196).
    expect(a).toMatchObject({ range: 'Masyw Śnieżnika', title: '❄️ Masyw Śnieżnika: 14–34 cm Thu–Fri+', sent: { cm: 24, until: '2026-12-04', updated: false } });
    expect(a!.message.split('\n')).toEqual([
      'Heaviest at Czarna Góra: about 24 cm over Thu 3–Fri 4, still snowing on Fri (models 14–34 cm).',
      'After it:',
      'Sat 5 Dec: 🐕 Czarna Góra 74 · high (avalanche level not available: check the bulletin before going)',
    ]);
  });

  it('says how many short-range runs bring the snowfall, right after the amount (#102)', () => {
    const shortRange = { days: {}, twoDays: { czarna: { '2026-12-03': { chancePct: 57, runs: 60 } } } };
    const [a] = snowAlerts(snow(11, 13), rangeOf, view({ shortRange }), {}, NOW).alerts;
    expect(a!.message.split('\n').slice(0, 2)).toEqual([
      'Heaviest at Czarna Góra: about 24 cm over Thu 3–Fri 4, still snowing on Fri (models 14–34 cm).',
      '34 of 60 runs bring 15+ cm (57%).',
    ]);
    // Without the runs, or for another day, nothing is added.
    const other = { days: {}, twoDays: { czarna: { '2026-12-04': { chancePct: 57, runs: 60 } } } };
    expect(snowAlerts(snow(11, 13), rangeOf, view({ shortRange: other }), {}, NOW).alerts[0]!.message).not.toContain('runs bring');
  });

  describe('the whole storm’s words (#196)', () => {
    // Thu 3–Sat 5 at 1+ cm, the 48 h that trigger it Thu–Fri; Sun 6 dry, the forecast's last day.
    const storm = (sun = true): SnowSummary => ({
      czarna: {
        '2026-12-03': { cm: 20, byModel: { ecmwf_ifs025: 18, icon_d2: 22 } },
        '2026-12-04': { cm: 20, byModel: { ecmwf_ifs025: 19, icon_d2: 23 } },
        '2026-12-05': { cm: 8, byModel: { ecmwf_ifs025: 10, icon_d2: 12 } },
        ...(sun && { '2026-12-06': { cm: 0, byModel: { ecmwf_ifs025: 0, icon_d2: 0 } } }),
      },
    });
    // A pick on Fri 4, inside the storm: "After it" starts at the storm's end, Sat 5, not the 48 h's.
    const modes = { ...view().modes, dog: [day('2026-12-04', [pick('praded', 80, 'dog', '2026-12-04')]), ...view().modes.dog] };

    it('tells the storm’s total, days and models, the trigger and what’s remembered still the 48 h', () => {
      const [a] = snowAlerts(storm(), rangeOf, view({ modes }), {}, NOW).alerts;
      expect(a).toMatchObject({ title: '❄️ Masyw Śnieżnika: 47–57 cm Thu–Sat', sent: { cm: 40, until: '2026-12-04', updated: false } });
      expect(a!.message.split('\n')).toEqual([
        'Heaviest at Czarna Góra: about 48 cm over Thu 3–Sat 5 (models 47–57 cm).',
        'After it:',
        'Sat 5 Dec: 🐕 Czarna Góra 74 · high (avalanche level not available: check the bulletin before going)',
      ]);
    });

    it('says it’s still snowing when the storm reaches the forecast’s last day', () => {
      const [a] = snowAlerts(storm(false), rangeOf, view({ modes }), {}, NOW).alerts;
      expect(a!.title).toBe('❄️ Masyw Śnieżnika: 47–57 cm Thu–Sat+');
      expect(a!.message.split('\n')[0]).toBe('Heaviest at Czarna Góra: about 48 cm over Thu 3–Sat 5, still snowing on Sat (models 47–57 cm).');
    });

    it('keeps "More:" and once per snowfall on the 48 h', () => {
      const told = { 'Masyw Śnieżnika': { cm: 24, until: '2026-12-04', updated: false } };
      const [more] = snowAlerts(storm(), rangeOf, view({ modes }), told, NOW).alerts; // 40 cm ≥ 24 × 1.5
      expect(more!.title).toBe('❄️ More: Masyw Śnieżn…: 47–57 cm Thu–Sat');
      expect(more!.message).toMatch(/^More snow than first forecast\. Heaviest at Czarna Góra: about 48 cm over Thu 3–Sat 5/);
      expect(snowAlerts(storm(), rangeOf, view({ modes }), { 'Masyw Śnieżnika': { cm: 30, until: '2026-12-04', updated: false } }, NOW).alerts).toEqual([]);
    });
  });

  it('names a Piste pick after it only on a day without a powder pick that would alert (#106)', () => {
    const piste = [day('2026-12-05', [pick('praded', 95, 'piste', '2026-12-05')])];
    const after = (dogScore: number, s = DEFAULT_SCORING) => {
      const dog = [day('2026-12-05', [pick('czarna', dogScore, 'dog', '2026-12-05')])];
      return snowAlerts(snow(11, 13), rangeOf, view({ modes: { ...view().modes, dog, piste } }), {}, NOW, s).alerts[0]!.message;
    };
    expect(after(74)).toContain('Sat 5 Dec: 🐕 Czarna Góra 74');
    expect(after(74)).not.toMatch(/⛷|Praděd/);
    // The splitboard's 66 and the dog's 60 wouldn't alert: Piste leads that day.
    expect(after(60)).toContain('Sat 5 Dec: ⛷ Praděd 95');
    // With the bar at 80, the dog's 74 wouldn't alert either: the same rule as pick alerts with those settings.
    expect(after(74, withOverrides({ alerts: { minScore: 80 } }))).toContain('Sat 5 Dec: ⛷ Praděd 95');
  });

  it('stays quiet below 15 cm in 48 h and for an out-of-date run', () => {
    expect(snowAlerts(snow(7, 7), rangeOf, view(), {}, NOW).alerts).toEqual([]);
    expect(snowAlerts(snow(11, 13), rangeOf, view({ outOfDate: true }), {}, NOW).alerts).toEqual([]);
  });

  it('tells a snowfall once; one update when the forecast grows half again, then nothing more', () => {
    const told = { 'Masyw Śnieżnika': { cm: 24, until: '2026-12-04', updated: false } };
    expect(snowAlerts(snow(12, 14), rangeOf, view(), told, NOW)).toEqual({ alerts: [], remember: told }); // 26 cm: same snowfall
    const [update] = snowAlerts(snow(18, 20), rangeOf, view(), told, NOW).alerts; // 38 cm ≥ 24 × 1.5
    // The models' 48 h: 13 + 15 and 23 + 25; the range name is cut to keep the title within 40 characters.
    expect(update).toMatchObject({ title: '❄️ More: Masyw Śnież…: 28–48 cm Thu–Fri+', sent: { cm: 38, updated: true } });
    expect([...update!.title].length).toBeLessThanOrEqual(40);
    expect(update!.message).toMatch(/^More snow than first forecast\./);
    expect(snowAlerts(snow(30, 30), rangeOf, view(), { 'Masyw Śnieżnika': update!.sent }, NOW).alerts).toEqual([]);
  });

  it('tells a new snowfall after the last one is over', () => {
    const over = { 'Masyw Śnieżnika': { cm: 30, until: '2026-12-02', updated: true } };
    const news = snowAlerts(snow(11, 13), rangeOf, view(), over, NOW);
    expect(news.alerts.map((a) => a.sent.updated)).toEqual([false]);
    expect(news.remember).toEqual({}); // the one that's over is forgotten
  });

  it('says “about” when fewer than two models cover it, and that it’s too early for picks when none are after it', () => {
    const one: SnowSummary = { czarna: { '2026-12-03': { cm: 9, byModel: { gfs_seamless: 9 } }, '2026-12-04': { cm: 9, byModel: {} } } };
    const [a] = snowAlerts(one, rangeOf, view({ modes: { lift: [], splitboard: [], dog: [], piste: [] } }), {}, NOW).alerts;
    expect(a!.title).toBe('❄️ Masyw Śnieżnika: about 18 cm Thu–Fri+');
    expect(a!.message).toMatch(/Too early to name spots after it/);
  });

  it('never looks at a day that has passed', () => {
    const past: SnowSummary = { czarna: { '2026-12-01': { cm: 40, byModel: {} }, '2026-12-02': { cm: 40, byModel: {} } } };
    expect(snowAlerts(past, rangeOf, view(), {}, NOW).alerts).toEqual([]);
  });

  it('keeps one long storm to one heads-up: the heaviest days moving past the end told is the same snowfall', () => {
    // Told on Wed about Wed–Thu; on Thu the heaviest 48 h are Fri–Sat (starting the day after the end told).
    const told = { 'Masyw Śnieżnika': { cm: 20, until: '2026-12-03', updated: false } };
    const storm: SnowSummary = {
      czarna: { '2026-12-03': { cm: 2, byModel: {} }, '2026-12-04': { cm: 9, byModel: {} }, '2026-12-05': { cm: 10, byModel: {} } },
    };
    const news = snowAlerts(storm, rangeOf, view(), told, NOW);
    expect(news.alerts).toEqual([]);
    // Its end moves on with it, so the next day's run still sees the same snowfall.
    expect(news.remember).toEqual({ 'Masyw Śnieżnika': { cm: 20, until: '2026-12-05', updated: false } });
    // A snowfall starting two days after the end told, a dry day between, is a new one.
    const later: SnowSummary = { czarna: { '2026-12-05': { cm: 10, byModel: {} }, '2026-12-06': { cm: 10, byModel: {} } } };
    expect(snowAlerts(later, rangeOf, view(), told, NOW).alerts.map((a) => a.sent.updated)).toEqual([false]);
  });

  it('sends at most three ranges from one run, the snowiest first', () => {
    const ranges = ['A', 'B', 'C', 'D', 'E'];
    const many: SnowSummary = Object.fromEntries(
      ranges.map((r, i) => [r, { '2026-12-03': { cm: 10 + i, byModel: {} }, '2026-12-04': { cm: 10, byModel: {} } }]),
    );
    const { alerts } = snowAlerts(many, Object.fromEntries(ranges.map((r) => [r, r])), view(), {}, NOW);
    expect(alerts.map((a) => a.range)).toEqual(['E', 'D', 'C']);
  });
});

describe('upcomingSnowfalls (#97)', () => {
  it('lists every range at the bar, one snowfall each, with each model’s total, the snowiest first', () => {
    const both = { ...snow(11, 13), praded: { '2026-12-03': { cm: 10, byModel: { gfs_seamless: 9 } }, '2026-12-04': { cm: 30, byModel: { gfs_seamless: 28 } } } };
    const list = upcomingSnowfalls(both, rangeOf, NOW);
    expect(list.map((f) => [f.range, f.spotId, f.cm])).toEqual([['Jeseníky', 'praded', 40], ['Masyw Śnieżnika', 'czarna', 24]]);
    expect(list[1]).toMatchObject({ from: '2026-12-03', until: '2026-12-04', lo: 14, hi: 34, byModel: { ecmwf_ifs025: 14, icon_d2: 34 } });
  });

  it('leaves out ranges below the bar and days before today', () => {
    expect(upcomingSnowfalls(snow(4, 5), rangeOf, NOW)).toEqual([]);
    expect(upcomingSnowfalls(snow(11, 13), rangeOf, Date.parse('2026-12-05T09:00:00Z'))).toEqual([]);
  });

  it('carries the forecast’s whole storm around the 48 h, from today on (#196)', () => {
    const long: SnowSummary = {
      czarna: {
        '2026-12-02': { cm: 30, byModel: {} }, // yesterday: never part of it
        '2026-12-03': { cm: 5, byModel: { ecmwf_ifs025: 4, icon_d2: 6 } },
        '2026-12-04': { cm: 12, byModel: { ecmwf_ifs025: 10, icon_d2: 14 } },
        '2026-12-05': { cm: 9, byModel: { ecmwf_ifs025: 8 } },
      },
    };
    const [f] = upcomingSnowfalls(long, rangeOf, NOW);
    expect(f).toMatchObject({ from: '2026-12-04', until: '2026-12-05', cm: 21 });
    expect(f!.storm).toEqual({ from: '2026-12-03', until: '2026-12-05', cm: 26, lo: null, hi: null, byModel: { ecmwf_ifs025: 22 }, stillSnowing: true });
  });

  it('is what the heads-up tells: the same range and amount', () => {
    const [f] = upcomingSnowfalls(snow(11, 13), rangeOf, NOW);
    const [a] = snowAlerts(snow(11, 13), rangeOf, view(), {}, NOW).alerts;
    expect(a!.range).toBe(f!.range);
    expect(a!.sent.cm).toBe(f!.cm);
  });
});
