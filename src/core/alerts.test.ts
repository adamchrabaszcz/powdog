import { describe, expect, it } from 'vitest';
import { pickAlerts } from './alerts.ts';
import type { Mode, Score } from './scoring/index.ts';
import type { DayPicks, LatestView } from './serve.ts';

// Pick alerts (#83): a really good pick coming up, once per mode, day and spot.

const NOW = Date.parse('2026-12-03T09:00:00Z'); // Thu
const score = (spotId: string, value: number, mode: Mode, confidence: Score['confidence'] = 'high'): Score => ({
  spotId,
  date: '2026-12-05',
  mode,
  score: value,
  excluded: false,
  scoreIfAllowed: null,
  failedRules: 0,
  facts: 0,
  notes: 1,
  confidence,
  confidenceWhy: null,
  avalancheLevel: 'unknown',
  reasons: ['avalanche level not available: check the bulletin before going', '24 cm new in 24 h', 'sunny 10:00–14:00', 'calm'],
});
const day = (date: string, picks: Score[]): DayPicks => ({ date, picks, nearMisses: [], best: picks[0]?.spotId ?? null });
const view = (dog: DayPicks[], over: Partial<LatestView> = {}): LatestView => ({
  runAt: '2026-12-03T04:17:00.000Z',
  ageHours: 4.7,
  outOfDate: false,
  spotNames: { czarna: 'Czarna Góra', praded: 'Praděd', long: 'Červenohorské sedlo and the long ridge' },
  problems: [],
  homeBase: true,
  modes: { lift: [], splitboard: [], dog, piste: [] },
  ...over,
});

describe('pickAlerts', () => {
  it('alerts the best pick of a day at the bar: short title, the avalanche note first in the message', () => {
    const [a, ...rest] = pickAlerts(view([day('2026-12-05', [score('czarna', 74, 'dog'), score('praded', 72, 'dog')])]), new Set(), NOW);
    expect(rest).toEqual([]); // the best of the day only
    expect(a).toMatchObject({ key: 'dog:2026-12-05:czarna', date: '2026-12-05', title: '🐕 Sat 5 Dec: Czarna Góra 74' });
    expect(a!.message.split('\n')).toEqual([
      'Splitboard with the dog, Sat 5 Dec: Czarna Góra, score 74, high confidence.',
      'avalanche level not available: check the bulletin before going',
      '24 cm new in 24 h',
      'sunny 10:00–14:00',
      'Run of Thu 05:17 (Warsaw time).',
    ]);
  });

  it('says so when the level’s bulletin has already ended, never as today’s (#186)', () => {
    const leveled = { ...score('czarna', 74, 'dog'), avalancheLevel: 2, reasons: ['avalanche danger 2', '24 cm new in 24 h'] };
    const avalanche = { czarna: { '2026-12-05': { until: '2026-12-03T08:00:00Z', expired: false } } };
    const [a] = pickAlerts(view([day('2026-12-05', [leveled])], { avalanche }), new Set(), NOW);
    expect(a!.message.split('\n').slice(1, 3)).toEqual(['avalanche danger 2 (bulletin for Sat 5 Dec, expired)', '24 cm new in 24 h']);
    const valid = { czarna: { '2026-12-05': { until: '2026-12-05T16:00:00Z', expired: false } } };
    expect(pickAlerts(view([day('2026-12-05', [leveled])], { avalanche: valid }), new Set(), NOW)[0]!.message).toContain('\navalanche danger 2\n');
  });

  it('alerts once: not again from the next run; a better spot that day does', () => {
    const v = view([day('2026-12-05', [score('czarna', 74, 'dog')])]);
    expect(pickAlerts(v, new Set(['dog:2026-12-05:czarna']), NOW)).toEqual([]);
    const better = view([day('2026-12-05', [score('praded', 78, 'dog')])]);
    expect(pickAlerts(better, new Set(['dog:2026-12-05:czarna']), NOW).map((a) => a.key)).toEqual(['dog:2026-12-05:praded']);
  });

  it('stays quiet below the bar, at low confidence, and for an out-of-date run', () => {
    expect(pickAlerts(view([day('2026-12-05', [score('czarna', 69, 'dog')])]), new Set(), NOW)).toEqual([]);
    expect(pickAlerts(view([day('2026-12-05', [score('czarna', 90, 'dog', 'low')])]), new Set(), NOW)).toEqual([]);
    expect(pickAlerts(view([day('2026-12-05', [score('czarna', 90, 'dog')])], { outOfDate: true }), new Set(), NOW)).toEqual([]);
  });

  it('looks at today and the next two days only, never a day that has passed', () => {
    const days = ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'].map((d) => day(d, [{ ...score('czarna', 80, 'dog'), date: d }]));
    expect(pickAlerts(view(days), new Set(), NOW).map((a) => a.date)).toEqual(['2026-12-03', '2026-12-04', '2026-12-05']);
  });

  it('sends the highest first, at most three from one run', () => {
    const v = view([day('2026-12-03', [score('a', 71, 'dog')]), day('2026-12-04', [score('b', 90, 'dog')]), day('2026-12-05', [score('c', 80, 'dog')])], {
      modes: {
        lift: [day('2026-12-03', [score('d', 85, 'lift')])],
        splitboard: [],
        dog: [day('2026-12-03', [score('a', 71, 'dog')]), day('2026-12-04', [score('b', 90, 'dog')]), day('2026-12-05', [score('c', 80, 'dog')])],
        piste: [],
      },
    });
    expect(pickAlerts(v, new Set(), NOW).map((a) => a.key)).toEqual(['dog:2026-12-04:b', 'lift:2026-12-03:d', 'dog:2026-12-05:c']);
  });

  describe('a powder day always wins (#106)', () => {
    const piste = [day('2026-12-04', [score('jasna', 90, 'piste')])];
    const withDog = (value: number, confidence: Score['confidence'] = 'high') =>
      view([day('2026-12-04', [score('czarna', value, 'dog', confidence)])], { modes: { lift: [], splitboard: [], dog: [day('2026-12-04', [score('czarna', value, 'dog', confidence)])], piste } });

    it('alerts the 72 powder pick, not the 90 Piste one, on the same day', () => {
      expect(pickAlerts(withDog(72), new Set(), NOW).map((a) => a.key)).toEqual(['dog:2026-12-04:czarna']);
    });

    it('alerts Piste on a day without a powder pick at the bar', () => {
      const [a, ...rest] = pickAlerts(withDog(60), new Set(), NOW);
      expect(rest).toEqual([]);
      expect(a).toMatchObject({ key: 'piste:2026-12-04:jasna', title: '⛷ Fri 4 Dec: jasna 90' });
      expect(a!.message.split('\n')[0]).toBe('Piste, Fri 4 Dec: jasna, score 90, high confidence.');
    });

    it('doesn’t let a low-confidence powder pick hold Piste back: it wouldn’t alert itself', () => {
      expect(pickAlerts(withDog(75, 'low'), new Set(), NOW).map((a) => a.key)).toEqual(['piste:2026-12-04:jasna']);
    });

    it('holds Piste back only on the powder day itself', () => {
      const v = withDog(72);
      const pisteNextDay = { ...v, modes: { ...v.modes, piste: [...piste, day('2026-12-05', [score('jasna', 85, 'piste')])] } };
      expect(pickAlerts(pisteNextDay, new Set(), NOW).map((a) => a.key)).toEqual(['piste:2026-12-05:jasna', 'dog:2026-12-04:czarna']);
    });
  });

  it('keeps a long spot name inside the 40 characters', () => {
    const [a] = pickAlerts(view([day('2026-12-05', [score('long', 74, 'dog')])]), new Set(), NOW);
    expect([...a!.title].length).toBeLessThanOrEqual(40);
    expect(a!.title).toMatch(/^🐕 Sat 5 Dec: Červenohorské.*… 74$/);
  });
});
