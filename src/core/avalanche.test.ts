import { describe, expect, it } from 'vitest';
import { type Aspect, type Bound, type Problem, avalancheTable, bandWords, bulletinNotOutYet, bulletinUrl, expiredWords, feedsOf, parseBulletins, readingFor, servedBulletins } from './avalanche.ts';
import at07 from './fixtures/eaws-at-07-2026-12-06.json' with { type: 'json' };
import cz from './fixtures/eaws-cz-2026-12-06.json' with { type: 'json' };
import pl from './fixtures/eaws-pl-2026-12-06.json' with { type: 'json' };
import sk from './fixtures/eaws-sk-2026-12-06.json' with { type: 'json' };
import type { Spot } from './spots.ts';

// Avalanche danger from the EAWS bulletins (#185): recorded on Sat 6 Dec 2026, read back as levels.

const spot = (id: string, feed: string, region: string, baseElevationM: number, topElevationM: number) =>
  ({ id, avalanche: { feed, region }, baseElevationM, topElevationM }) as Spot;
const jasna = spot('jasna-chopok', 'SK', 'SK-05', 1100, 2024);
const stubai = spot('stubai-glacier', 'AT-07', 'AT-07-22', 1750, 3210);
const praded = spot('praded', 'CZ', 'CZ-06', 800, 1491);
const DAY = '2026-12-06';

describe('parseBulletins', () => {
  it('reads each bulletin’s regions, validity and ratings, with their height bands', () => {
    const [first] = parseBulletins(sk);
    expect(first).toEqual({
      regions: ['SK-01', 'SK-02', 'SK-03', 'SK-05'],
      from: '2026-12-05T23:00:00+00:00',
      until: '2026-12-06T23:00:00+00:00',
      ratings: [
        { level: 1, unrated: false, lowerM: null, upperM: 1600, treeline: false },
        { level: 2, unrated: false, lowerM: 1600, upperM: null, treeline: false },
      ],
      problems: [{ type: 'persistent_weak_layers', aspects: ['N', 'NE', 'E', 'W', 'NW'], lower: 1600, upper: null }],
    });
    // "Treeline" kept as such: it has no height here.
    expect(parseBulletins(sk)[1]!.problems[0]).toMatchObject({ lower: 'treeline', upper: null });
  });

  it('reads a problem’s kind and aspects only when it knows them, never a guess (#186)', () => {
    const json = {
      bulletins: [
        {
          regions: [{ regionID: 'R' }],
          validTime: { startTime: '2026-12-06T00:00:00Z', endTime: '2026-12-07T00:00:00Z' },
          avalancheProblems: [
            { problemType: 'wind_slab', aspects: ['NW', 'N', 'up'], elevation: { lowerBound: '2000', upperBound: '2800' } },
            { problemType: 'favourable_situation' },
            { problemType: 'snow_monster', aspects: ['N'] },
            { problemType: 'wet_snow' },
          ],
        },
      ],
    };
    expect(parseBulletins(json)[0]!.problems).toEqual([
      { type: 'wind_slab', aspects: ['N', 'NW'], lower: 2000, upper: 2800 },
      { type: 'wet_snow', aspects: [], lower: null, upper: null },
    ]);
  });

  it('reads a rating without a level as none: "no rating", "no snow", missing', () => {
    expect(parseBulletins(cz).flatMap((b) => b.ratings.map((r) => r.level))).toEqual([null, null]); // early season, 6 Dec
    const odd = { bulletins: [{ regions: [{ regionID: 'X' }], validTime: { startTime: 'a', endTime: 'b' }, dangerRatings: [{ mainValue: 'no_snow' }, { mainValue: 'no_rating' }, {}] }] };
    expect(parseBulletins(odd)[0]!.ratings.map((r) => r.level)).toEqual([null, null, null]);
    // No snow isn't the same as not rated (#188 review): only the second and third were never assessed.
    expect(parseBulletins(odd)[0]!.ratings.map((r) => r.unrated)).toEqual([false, true, true]);
  });

  it('leaves out what it can’t read, and reads nothing from something that isn’t a feed', () => {
    expect(parseBulletins({ bulletins: [{ regions: [], validTime: {} }, 'x'] })).toEqual([]);
    for (const v of [null, {}, [], 'feed']) expect(parseBulletins(v)).toEqual([]);
  });
});

describe('readingFor: a spot’s level on a day', () => {
  it('takes the highest rating between the spot’s base and top: the safe side', () => {
    // Jasná, 1100–2024 m: low below 1600 m, moderate above; it reaches both.
    expect(readingFor(jasna, parseBulletins(sk), DAY)).toMatchObject({ level: 2, from: '2026-12-05T23:00:00+00:00', until: '2026-12-06T23:00:00+00:00' });
    // A spot wholly below 1600 m reaches only the lower band.
    expect(readingFor({ ...jasna, topElevationM: 1500 }, parseBulletins(sk), DAY)?.level).toBe(1);
  });

  it('reads only the bulletin naming the spot’s own micro-region, not the others in its feed (#31)', () => {
    // Tyrol: AT-07-22 (Stubai Alps Central) is low below 2600 m, moderate above; another bulletin is moderate from 2400 m.
    const reading = readingFor(stubai, parseBulletins(at07), DAY);
    expect(reading?.level).toBe(2);
    // Its own bulletin's weak layer above 2600 m, not the other's 2400–2900 m band merged in.
    expect(reading?.problems).toEqual([{ type: 'persistent_weak_layers', aspects: ['N', 'NE', 'E', 'W', 'NW'], lower: 2600, upper: null }]);
    // A spot whose region is the whole feed is named by no bulletin: no reading, not every micro-region inside it.
    expect(readingFor({ ...stubai, avalanche: { feed: 'AT-07', region: 'AT-07' } }, parseBulletins(at07), DAY)).toBeNull();
    // A spot reaching only the lower band reads low from its own bulletin, the 2400 m band not counting.
    expect(readingFor({ ...stubai, topElevationM: 2500 }, parseBulletins(at07), DAY)?.level).toBe(1);
  });

  it('keeps the problems that reach the spot, one per kind, aspects and bands merged (#186)', () => {
    // Stubai Alps Central: a persistent weak layer above 2600 m; the glacier reaches 3210 m.
    expect(readingFor(stubai, parseBulletins(at07), DAY)?.problems).toEqual([{ type: 'persistent_weak_layers', aspects: ['N', 'NE', 'E', 'W', 'NW'], lower: 2600, upper: null }]);
    // A spot topping out at 2000 m reaches neither.
    expect(readingFor({ ...stubai, topElevationM: 2000 }, parseBulletins(at07), DAY)?.problems).toEqual([]);
    // Bands that can't be put together (a height and "treeline") give the wider one; kinds in EAWS order.
    const b = (lower: Bound, aspects: Aspect[], type: Problem['type'] = 'wind_slab') => ({
      regions: ['R'], from: '2026-12-06T00:00:00Z', until: '2026-12-07T00:00:00Z', ratings: [], problems: [{ type, aspects, lower, upper: null }],
    });
    expect(readingFor(spot('x', 'R', 'R', 500, 2500), [b(2000, ['N']), b('treeline', ['E']), b(null, [], 'new_snow')], DAY)?.problems).toEqual([
      { type: 'new_snow', aspects: [], lower: null, upper: null },
      { type: 'wind_slab', aspects: ['N', 'E'], lower: null, upper: null },
    ]);
  });

  it('is unknown, never a guess, when the bulletin has no rating', () => {
    expect(readingFor(praded, parseBulletins(cz), DAY)).toEqual({ level: 'unknown', noLevel: true, from: '2026-12-06T08:48:02+01:00', until: '2026-12-07T08:48:02+01:00', problems: [] });
  });

  it('says a bulletin gives no level only when no band reaching the spot has one, never when it’s partly rated (#222 review)', () => {
    const bulletin = (dangerRatings: object[]) =>
      parseBulletins({ bulletins: [{ regions: [{ regionID: 'R' }], validTime: { startTime: '2026-12-06T00:00:00Z', endTime: '2026-12-07T00:00:00Z' }, dangerRatings }] });
    const x = spot('x', 'R', 'R', 1100, 1900);
    // No rating only: GOPR Karkonosze on 6 Dec 2026.
    expect(readingFor(spot('szrenica', 'PL', 'PL-01', 690, 1362), parseBulletins(pl), DAY)).toMatchObject({ level: 'unknown', noLevel: true });
    // No ratings at all, text only.
    expect(readingFor(x, bulletin([]), DAY)).toMatchObject({ level: 'unknown', noLevel: true });
    // Considerable above 1500 m, not rated below: unknown (#188), but a level was given, so not "no level".
    const partly = readingFor(x, bulletin([{ mainValue: 'considerable', elevation: { lowerBound: '1500' } }, { mainValue: 'no_rating', elevation: { upperBound: '1500' } }]), DAY)!;
    expect(partly.level).toBe('unknown');
    expect(partly).not.toHaveProperty('noLevel');
    // Fully rated: the level, no flag.
    const rated = readingFor(x, bulletin([{ mainValue: 'moderate' }]), DAY)!;
    expect(rated.level).toBe(2);
    expect(rated).not.toHaveProperty('noLevel');
  });

  it('counts a bulletin only on the day it’s valid at midday, and only for its own regions', () => {
    expect(readingFor(jasna, parseBulletins(sk), '2026-12-07')).toBeNull(); // ends 23:00 UTC on the 6th
    expect(readingFor(spot('x', 'SK', 'SK-06', 1000, 2000), parseBulletins(sk), DAY)?.level).toBe(1); // the other bulletin
    expect(readingFor(spot('x', 'SK', 'SK-99', 1000, 2000), parseBulletins(sk), DAY)).toBeNull();
    expect(readingFor({ ...jasna, avalanche: null }, parseBulletins(sk), DAY)).toBeNull();
  });

  it('is unknown when a band reaching the spot wasn’t rated, never lower than the service said (#188 review)', () => {
    const mixed = (upper: object) =>
      parseBulletins({
        bulletins: [{ regions: [{ regionID: 'R' }], validTime: { startTime: '2026-12-06T00:00:00Z', endTime: '2026-12-07T00:00:00Z' }, dangerRatings: [{ mainValue: 'low', elevation: { upperBound: '2200' } }, { ...upper, elevation: { lowerBound: '2200' } }] }],
      });
    // Low below 2200 m, the band above not rated: a spot reaching 2900 m is unknown, not 1.
    expect(readingFor(spot('x', 'R', 'R', 1800, 2900), mixed({ mainValue: 'no_rating' }), DAY)?.level).toBe('unknown');
    expect(readingFor(spot('x', 'R', 'R', 1800, 2900), mixed({}), DAY)?.level).toBe('unknown');
    // A spot below 2200 m doesn't reach the unrated band: low.
    expect(readingFor(spot('x', 'R', 'R', 1000, 2000), mixed({ mainValue: 'no_rating' }), DAY)?.level).toBe(1);
    // No snow up there isn't a gap: the level below stands.
    expect(readingFor(spot('x', 'R', 'R', 1800, 2900), mixed({ mainValue: 'no_snow' }), DAY)?.level).toBe(1);
  });

  it('reads the Polish Karkonosze from the PL file, not Babia Góra or Bieszczady beside it (#30)', () => {
    // On 6 Dec 2026: Karkonosze not rated (unknown), Babia Góra low, Bieszczady no snow.
    const szrenica = spot('szrenica', 'PL', 'PL-01', 690, 1362);
    expect(readingFor(szrenica, parseBulletins(pl), DAY)).toMatchObject({ level: 'unknown', from: '2026-12-05T17:15:08+01:00', until: '2026-12-06T17:15:08+01:00' });
    expect(readingFor(spot('x', 'PL', 'PL-02', 700, 1700), parseBulletins(pl), DAY)?.level).toBe(1);
  });

  it('counts a band at the treeline for every spot, its height being unknown here', () => {
    const b = parseBulletins({ bulletins: [{ regions: [{ regionID: 'R' }], validTime: { startTime: '2026-12-06T00:00:00Z', endTime: '2026-12-07T00:00:00Z' }, dangerRatings: [{ mainValue: 'considerable', elevation: { lowerBound: 'treeline' } }, { mainValue: 'low' }] }] });
    expect(readingFor(spot('x', 'R', 'R', 500, 900), b, DAY)?.level).toBe(3);
  });

  it('takes the higher level of a split day, morning or afternoon', () => {
    const b = parseBulletins({
      bulletins: [{ regions: [{ regionID: 'R' }], validTime: { startTime: '2026-12-06T00:00:00Z', endTime: '2026-12-07T00:00:00Z' }, dangerRatings: [{ mainValue: 'moderate', validTimePeriod: 'earlier' }, { mainValue: 'considerable', validTimePeriod: 'later' }] }],
    });
    expect(readingFor(spot('x', 'R', 'R', 500, 900), b, DAY)?.level).toBe(3);
  });
});

describe('a bulletin rating only part of a spot’s heights (#231, ADR 0016)', () => {
  const bulletin = (dangerRatings: object[]) =>
    parseBulletins({ bulletins: [{ regions: [{ regionID: 'R' }], validTime: { startTime: '2026-12-11T00:00:00Z', endTime: '2026-12-12T00:00:00Z' }, dangerRatings }] });
  const D = '2026-12-11';
  // Made up after 11 Dec 2026: low above 1300 m only, on a spot from 690 to 1362 m.
  const low = (upper?: object) => bulletin([{ mainValue: 'low', elevation: { lowerBound: '1300' } }, ...(upper ? [upper] : [])]);
  const x = spot('x', 'R', 'R', 690, 1362);

  it('keeps the rated band when the rest isn’t mentioned, its level as before (#188)', () => {
    expect(readingFor(x, low(), D)).toMatchObject({ level: 1, rated: { level: 1, lowerM: 1300, upperM: null } });
    expect(readingFor(x, low(), D)).not.toHaveProperty('noLevel');
  });

  it('keeps it next to a "no rating" band below, the level still unknown', () => {
    const r = readingFor(x, low({ mainValue: 'no_rating', elevation: { upperBound: '1300' } }), D)!;
    expect(r.level).toBe('unknown');
    expect(r).not.toHaveProperty('noLevel');
    expect(r.rated).toEqual({ level: 1, lowerM: 1300, upperM: null });
  });

  it('takes the highest level and the union of the bounds of several rated bands', () => {
    const two = bulletin([
      { mainValue: 'low', elevation: { lowerBound: '1000', upperBound: '1200' } },
      { mainValue: 'moderate', elevation: { lowerBound: '1200', upperBound: '1300' } },
    ]);
    expect(readingFor(x, two, D)!.rated).toEqual({ level: 2, lowerM: 1000, upperM: 1300 });
  });

  it('has none when the rated bands cover the spot, nothing is rated, or a band says "treeline"', () => {
    expect(readingFor({ ...x, baseElevationM: 1400, topElevationM: 2000 }, low(), D)).not.toHaveProperty('rated');
    expect(readingFor(jasna, parseBulletins(sk), DAY)).not.toHaveProperty('rated'); // below and above 1600 m: every height
    expect(readingFor(x, bulletin([{ mainValue: 'moderate' }]), D)).not.toHaveProperty('rated');
    expect(readingFor(x, bulletin([{ mainValue: 'no_rating' }]), D)).not.toHaveProperty('rated');
    expect(readingFor(x, bulletin([{ mainValue: 'considerable', elevation: { lowerBound: 'treeline' } }]), D)).not.toHaveProperty('rated');
  });

  it('carries it to the view and words it with the bulletins to read, and our base when it reads no snow', () => {
    const table = avalancheTable([x], low(), [D]);
    const served = servedBulletins(table, new Set(['x']), Date.parse('2026-12-11T10:00:00Z'));
    expect(served.x![D]!.rated).toEqual({ level: 1, lowerM: 1300, upperM: null });
    const s = { spotId: 'x', date: D };
    expect(bandWords(served, s)).toBe('1 above 1300 m, not rated below: read the bulletin');
    expect(bandWords(served, s, { depthCm: 0 })).toBe('1 above 1300 m, not rated below: read the bulletin; ~ no snow at the base');
    expect(bandWords(served, s, { depthCm: 4 })).toBe('1 above 1300 m, not rated below: read the bulletin');
    const as = (rated: object) => bandWords({ x: { [D]: { until: '', expired: false, rated: rated as never } } }, s);
    expect(as({ level: 2, lowerM: null, upperM: 1800 })).toBe('2 below 1800 m, not rated above: read the bulletin');
    expect(as({ level: 3, lowerM: 1000, upperM: 1300 })).toBe('3 1000–1300 m, not rated outside it: read the bulletin');
    // Nothing without a partial band: none read, another day, or one rated at every height.
    expect(bandWords(undefined, s)).toBeNull();
    expect(bandWords(served, { ...s, date: '2026-12-12' })).toBeNull();
    expect(bandWords(servedBulletins(avalancheTable([x], bulletin([{ mainValue: 'low' }]), [D]), new Set(['x']), 0), s)).toBeNull();
  });
});

describe('the feeds and the table', () => {
  it('names each feed once, and its file for a day', () => {
    expect(feedsOf([jasna, stubai, praded, { ...praded, id: 'y' }, { ...jasna, avalanche: null }])).toEqual(['AT-07', 'CZ', 'SK']);
    expect(bulletinUrl('PL-12', DAY)).toBe('https://static.avalanche.report/eaws_bulletins/2026-12-06/2026-12-06-PL-12.json');
  });

  it('gives every spot its readings per day, leaving out what no bulletin covers', () => {
    const table = avalancheTable([jasna, praded], [...parseBulletins(sk), ...parseBulletins(cz)], [DAY, '2026-12-07']);
    expect(Object.keys(table['jasna-chopok']!)).toEqual([DAY]);
    expect(table.praded![DAY]!.level).toBe('unknown');
    expect(table.praded!['2026-12-07']).toBeUndefined(); // the Czech bulletin ends 08:48 on the 7th: before midday
  });

  it('says a day after the run’s without a reading isn’t out yet; today without one is missing (#206)', () => {
    const readings = avalancheTable([jasna], parseBulletins(sk), [DAY])['jasna-chopok'];
    expect(bulletinNotOutYet(readings, '2026-12-07', DAY)).toBe(true);
    expect(bulletinNotOutYet(readings, '2026-12-08', DAY)).toBe(true);
    // No reading on any day: day 3 isn't out yet; tomorrow may be a failed fetch, as today's is missing too (#206 review).
    expect(bulletinNotOutYet(undefined, '2026-12-08', DAY)).toBe(true);
    expect(bulletinNotOutYet(undefined, '2026-12-07', DAY)).toBe(false);
    expect(bulletinNotOutYet({}, '2026-12-07', DAY)).toBe(false);
    expect(bulletinNotOutYet(readings, DAY, DAY)).toBe(false); // read
    expect(bulletinNotOutYet(undefined, DAY, DAY)).toBe(false); // today's missing: not "later"
    expect(bulletinNotOutYet({ '2026-12-07': { level: 'unknown' } }, '2026-12-07', DAY)).toBe(false); // read, not rated
  });
});

describe('served bulletins: a level never shown past its bulletin (#186)', () => {
  // The Tyrol bulletin for the 6th ends at 17:00 local, 16:00 UTC: between the 10:17 and 16:17 UTC runs.
  const table = avalancheTable([stubai, praded], parseBulletins(at07), [DAY]);
  const until = table['stubai-glacier']![DAY]!.until;
  const at = (iso: string) => Date.parse(iso);
  const score = { spotId: 'stubai-glacier', date: DAY, avalancheLevel: 2 } as const;

  it('keeps each named spot’s end per day, whether it has passed, and its problems', () => {
    expect(until).toBe('2026-12-06T16:00:00+00:00');
    const problems = table['stubai-glacier']![DAY]!.problems;
    expect(servedBulletins(table, new Set(['stubai-glacier', 'nowhere']), at('2026-12-06T15:59:00Z'))).toEqual({ 'stubai-glacier': { [DAY]: { until, expired: false, problems } } });
    // A run before #186 has no problems: none passed on, not an empty list.
    const before = { x: { [DAY]: { level: 2 as const, from: '', until } } };
    expect(servedBulletins(before, new Set(['x']), 0)).toEqual({ x: { [DAY]: { until, expired: false } } });
    expect(servedBulletins(table, new Set(['stubai-glacier']), Date.parse(until))['stubai-glacier']![DAY]!.expired).toBe(true);
    expect(servedBulletins(undefined, new Set(['stubai-glacier']), 0)).toEqual({}); // a run before #185
  });

  it('says "expired" with the day the bulletin is for, from the flag or from a later clock', () => {
    const valid = servedBulletins(table, new Set(['stubai-glacier']), at('2026-12-06T15:00:00Z'));
    expect(expiredWords(valid, score)).toBeNull();
    expect(expiredWords(valid, score, at('2026-12-06T15:30:00Z'))).toBeNull();
    expect(expiredWords(valid, score, at('2026-12-06T16:30:00Z'))).toBe('bulletin for Sun 6 Dec, expired');
    const ended = servedBulletins(table, new Set(['stubai-glacier']), at('2026-12-06T16:30:00Z'));
    expect(expiredWords(ended, score)).toBe('bulletin for Sun 6 Dec, expired');
  });

  it('says nothing for a score without a level, nor for a spot or day without a bulletin', () => {
    const ended = servedBulletins(table, new Set(['stubai-glacier']), at('2026-12-07T00:00:00Z'));
    expect(expiredWords(ended, { ...score, avalancheLevel: 'unknown' })).toBeNull();
    expect(expiredWords(ended, { ...score, date: '2026-12-07' })).toBeNull();
    expect(expiredWords(ended, { ...score, spotId: 'praded' })).toBeNull();
  });
});
