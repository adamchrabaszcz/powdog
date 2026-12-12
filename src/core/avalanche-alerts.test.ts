import { describe, expect, it } from 'vitest';
import { avalancheAlerts } from './avalanche-alerts.ts';
import type { Mode, Score } from './scoring/index.ts';
import type { DayPicks, LatestView } from './serve.ts';

// Avalanche alerts (#187): a watched spot's level rising to the bar, once per rise. Places are made up.

const NOW = Date.parse('2026-12-07T09:00:00Z'); // Mon
const TODAY = '2026-12-07';
const TOMORROW = '2026-12-08';

const score = (spotId: string, level: Score['avalancheLevel'], mode: Mode, over: Partial<Score> = {}): Score => ({
  spotId,
  date: TODAY,
  mode,
  score: 75,
  excluded: false,
  scoreIfAllowed: null,
  failedRules: 0,
  facts: 0,
  notes: 1,
  confidence: 'high',
  confidenceWhy: null,
  avalancheLevel: level,
  reasons: [`avalanche danger ${level}`, '24 cm new in 24 h'],
  ...over,
});
/** A near miss the level put out, as dog.ts words it. */
const outByLevel = (spotId: string, level: number, date = TODAY) =>
  score(spotId, level, 'dog', { date, excluded: true, scoreIfAllowed: 72, failedRules: 1, reasons: [`avalanche danger ${level}: too high for the dog`, `avalanche danger ${level}`] });
const day = (date: string, picks: Score[], nearMisses: Score[] = []): DayPicks => ({ date, picks, nearMisses, best: picks[0]?.spotId ?? null });
const bulletin = (until = '2026-12-07T16:00:00Z', problems: NonNullable<LatestView['avalanche']>[string][string]['problems'] = []) => ({ until, expired: false, problems });
const view = (modes: Partial<Record<Mode, DayPicks[]>>, over: Partial<LatestView> = {}): LatestView => ({
  runAt: '2026-12-07T04:17:00.000Z',
  ageHours: 4.7,
  outOfDate: false,
  spotNames: { szrenica: 'Szrenica', praded: 'Praděd', jasna: 'Jasná Chopok', long: 'Červenohorské sedlo and the long ridge' },
  problems: [],
  homeBase: true,
  modes: { lift: [], splitboard: [], dog: [], piste: [], ...modes },
  avalanche: {
    szrenica: { [TODAY]: bulletin(), [TOMORROW]: bulletin('2026-12-08T16:00:00Z') },
    praded: { [TODAY]: bulletin() },
    jasna: { [TODAY]: bulletin() },
    long: { [TODAY]: bulletin() },
  },
  ...over,
});

describe('avalancheAlerts', () => {
  it('tells when a pick’s level reaches the bar: short title, the level in words, the bulletin’s problems, where to check', () => {
    const problems = [{ type: 'wind_slab' as const, aspects: ['N' as const, 'NE' as const], lower: 1200, upper: null }];
    const v = view({ lift: [day(TODAY, [score('szrenica', 3, 'lift')])] }, { avalanche: { szrenica: { [TODAY]: bulletin('2026-12-07T16:22:00Z', problems) } } });
    const { alerts, remember } = avalancheAlerts(v, {}, NOW);
    expect(alerts).toEqual([
      {
        spotId: 'szrenica',
        level: 3,
        title: '⚠ Szrenica: danger 3 Mon',
        message: [
          'Avalanche danger 3 (considerable) at Szrenica, Mon 7 Dec.',
          'Wind slab, on north, north-east slopes, 1200 m and above',
          'In your picks for Lift powder.',
          'Bulletin for Mon 7 Dec, valid until Mon 17:22: check it before going.',
        ].join('\n'),
      },
    ]);
    expect(remember).toEqual({}); // the Worker remembers each alert once it's sent
  });

  it('stays quiet below the bar, and without a level: unknown or no bulletin', () => {
    expect(avalancheAlerts(view({ lift: [day(TODAY, [score('szrenica', 2, 'lift')])] }), {}, NOW).alerts).toEqual([]);
    expect(avalancheAlerts(view({ lift: [day(TODAY, [score('szrenica', 'unknown', 'lift'), score('praded', null, 'lift')])] }), {}, NOW).alerts).toEqual([]);
  });

  it('watches a spot the level put out of the picks, so the dog’s spot at 3 is told, not dropped', () => {
    const { alerts } = avalancheAlerts(view({ dog: [day(TODAY, [score('jasna', 2, 'dog')], [outByLevel('praded', 3)])] }), {}, NOW);
    expect(alerts.map((a) => a.spotId)).toEqual(['praded']);
    expect(alerts[0]!.message).toContain('\nOut for Splitboard with the dog because of it.\n');
    // A near miss out for something else isn't watched, whatever its level.
    const windy = score('praded', 3, 'dog', { excluded: true, scoreIfAllowed: 72, failedRules: 1, reasons: ['wind 40 km/h: too windy for the dog', 'avalanche danger 3'] });
    expect(avalancheAlerts(view({ dog: [day(TODAY, [], [windy])] }), {}, NOW).alerts).toEqual([]);
  });

  it('doesn’t watch a nearby spot, whatever its level: only picks and near misses the level put out (#248)', () => {
    const v = view({ lift: [{ ...day(TODAY, [score('jasna', 2, 'lift')]), nearby: [score('praded', 4, 'lift')] }] });
    expect(avalancheAlerts(v, {}, NOW).alerts).toEqual([]);
  });

  it('tells once per rise: not again at the same level, again when it rises further', () => {
    const at = (level: number) => view({ lift: [day(TODAY, [score('szrenica', level, 'lift')])] });
    expect(avalancheAlerts(at(3), { szrenica: 3 }, NOW).alerts).toEqual([]);
    const [up] = avalancheAlerts(at(4), { szrenica: 3 }, NOW).alerts;
    expect(up).toMatchObject({ level: 4, title: '⚠ Szrenica: danger 4 Mon' });
    expect(up!.message.split('\n')[0]).toBe('Avalanche danger 4 (high) at Szrenica, Mon 7 Dec, up from 3.');
  });

  it('tells a rise back to a level already told: 4, then 3 for days, then 4 again (#191 review)', () => {
    const at = (level: number) => view({ lift: [day(TODAY, [score('szrenica', level, 'lift')])] });
    const down = avalancheAlerts(at(3), { szrenica: 4 }, NOW);
    expect(down).toEqual({ alerts: [], remember: { szrenica: 3 } });
    const [again] = avalancheAlerts(at(4), down.remember, NOW).alerts;
    expect(again!.message.split('\n')[0]).toBe('Avalanche danger 4 (high) at Szrenica, Mon 7 Dec, up from 3.');
    // An ended bulletin gives no reading: the level remembered stays, so the evening's expiry tells nothing.
    const ended = view({ lift: [day(TODAY, [score('szrenica', 3, 'lift')])] }, { avalanche: { szrenica: { [TODAY]: { ...bulletin(), expired: true } } } });
    expect(avalancheAlerts(ended, { szrenica: 4 }, NOW).remember).toEqual({ szrenica: 4 });
  });

  it('forgets a spot once a valid bulletin puts it below the bar; an ended or unrated one changes nothing', () => {
    const at = (level: Score['avalancheLevel'], over: Partial<LatestView> = {}) => view({ lift: [day(TODAY, [score('szrenica', level, 'lift')])] }, over);
    expect(avalancheAlerts(at(2), { szrenica: 3 }, NOW).remember).toEqual({});
    // The evening's expiry, or a bulletin without a rating: still remembered, so tomorrow's 3 isn't news.
    const ended = { avalanche: { szrenica: { [TODAY]: { ...bulletin(), expired: true } } } };
    expect(avalancheAlerts(at(2, ended), { szrenica: 3 }, NOW).remember).toEqual({ szrenica: 3 });
    expect(avalancheAlerts(at('unknown'), { szrenica: 3 }, NOW).remember).toEqual({ szrenica: 3 });
    // A spot no longer in the picks is kept too: picks change between runs, the danger doesn't.
    expect(avalancheAlerts(view({}), { szrenica: 3 }, NOW).remember).toEqual({ szrenica: 3 });
  });

  it('never tells from a bulletin that has ended, nor from an out-of-date run', () => {
    const v = view({ lift: [day(TODAY, [score('szrenica', 4, 'lift')])] });
    expect(avalancheAlerts(v, {}, Date.parse('2026-12-07T16:30:00Z')).alerts).toEqual([]); // past its end, by the clock
    expect(avalancheAlerts({ ...v, outOfDate: true }, { praded: 3 }, NOW)).toEqual({ alerts: [], remember: { praded: 3 } });
  });

  it('looks at today and tomorrow only, the higher day told, and the highest few first', () => {
    const later = score('szrenica', 4, 'lift', { date: '2026-12-09' });
    expect(avalancheAlerts(view({ lift: [day('2026-12-09', [later])] }), {}, NOW).alerts).toEqual([]);
    const two = view({ lift: [day(TODAY, [score('szrenica', 3, 'lift')]), day(TOMORROW, [score('szrenica', 4, 'lift', { date: TOMORROW })])] });
    expect(avalancheAlerts(two, {}, NOW).alerts[0]!.title).toBe('⚠ Szrenica: danger 4 Tue');
    const many = view({
      lift: [day(TODAY, [score('szrenica', 3, 'lift'), score('praded', 4, 'lift'), score('jasna', 3, 'lift'), score('long', 5, 'lift')])],
    });
    const alerts = avalancheAlerts(many, {}, NOW).alerts;
    expect(alerts.map((a) => a.spotId)).toEqual(['long', 'praded', 'jasna']); // at most alerts.maxPerRun (3)
    expect(alerts[0]!.title.length).toBeLessThanOrEqual(40);
  });

  it('names every mode that watches the spot', () => {
    const v = view({ lift: [day(TODAY, [score('szrenica', 3, 'lift')])], splitboard: [day(TODAY, [score('szrenica', 3, 'splitboard')])], dog: [day(TODAY, [], [outByLevel('szrenica', 3)])] });
    const [a] = avalancheAlerts(v, {}, NOW).alerts;
    expect(a!.message).toContain('\nIn your picks for Lift powder, Splitboard.\nOut for Splitboard with the dog because of it.\n');
  });
});
