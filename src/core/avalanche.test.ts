import { describe, expect, it } from 'vitest';
import { avalancheTable, bulletinUrl, feedsOf, parseBulletins, readingFor } from './avalanche.ts';
import at07 from './fixtures/eaws-at-07-2026-12-06.json' with { type: 'json' };
import cz from './fixtures/eaws-cz-2026-12-06.json' with { type: 'json' };
import pl from './fixtures/eaws-pl-2026-12-06.json' with { type: 'json' };
import sk from './fixtures/eaws-sk-2026-12-06.json' with { type: 'json' };
import type { Spot } from './spots.ts';

// Avalanche danger from the EAWS bulletins (#185): recorded on Sat 6 Dec 2026, read back as levels.

const spot = (id: string, feed: string, region: string, baseElevationM: number, topElevationM: number) =>
  ({ id, avalanche: { feed, region }, baseElevationM, topElevationM }) as Spot;
const jasna = spot('jasna-chopok', 'SK', 'SK-05', 1100, 2024);
const stubai = spot('stubai-glacier', 'AT-07', 'AT-07', 1750, 3210);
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
    });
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
    expect(readingFor(jasna, parseBulletins(sk), DAY)).toEqual({ level: 2, from: '2026-12-05T23:00:00+00:00', until: '2026-12-06T23:00:00+00:00' });
    // A spot wholly below 1600 m reaches only the lower band.
    expect(readingFor({ ...jasna, topElevationM: 1500 }, parseBulletins(sk), DAY)?.level).toBe(1);
  });

  it('takes the highest of the micro-regions inside the spot’s region, until #31 maps spots to them', () => {
    // Tyrol: low in most, moderate above 2400 or 2600 m in some; the Stubai glacier reaches 3210 m.
    expect(readingFor(stubai, parseBulletins(at07), DAY)?.level).toBe(2);
  });

  it('is unknown, never a guess, when the bulletin has no rating', () => {
    expect(readingFor(praded, parseBulletins(cz), DAY)).toEqual({ level: 'unknown', from: '2026-12-06T08:48:02+01:00', until: '2026-12-07T08:48:02+01:00' });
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
    expect(readingFor(szrenica, parseBulletins(pl), DAY)).toEqual({ level: 'unknown', from: '2026-12-05T17:15:08+01:00', until: '2026-12-06T17:15:08+01:00' });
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
});
