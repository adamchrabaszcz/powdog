import { describe, expect, it } from 'vitest';
import { bestDay, parseFavouriteChange } from './favourites.ts';
import type { Score } from './scoring/index.ts';

// A user's favourite spots (#268): the change a star sends, and a favourite's best day. Ids are made up.

describe('parseFavouriteChange', () => {
  it('takes a spot id and whether it’s a favourite', () => {
    expect(parseFavouriteChange({ spotId: 'spot-a', favourite: true })).toEqual({ spotId: 'spot-a', favourite: true });
    expect(parseFavouriteChange({ favourite: false, spotId: 'spot-a' })).toEqual({ spotId: 'spot-a', favourite: false });
  });

  it.each([
    null,
    'spot-a',
    [],
    [{ spotId: 'spot-a', favourite: true }],
    {},
    { spotId: 'spot-a' },
    { favourite: true },
    { spotId: '', favourite: true },
    { spotId: 42, favourite: true },
    { spotId: 'spot-a', favourite: 'yes' },
    { spotId: 'spot-a', favourite: 1 },
    { spotId: 'spot-a', favourite: true, extra: 1 },
  ])('refuses %j', (body) => {
    expect(parseFavouriteChange(body)).toBeNull();
  });
});

describe('bestDay', () => {
  const score = (value: number, over: Partial<Score> = {}) => ({ score: value, excluded: false, scoreIfAllowed: null, ...over }) as Score;

  it('is the best day by the ranking’s order, the earliest on a tie, a day out only when every day is', () => {
    const days = [
      { date: '2026-12-01', score: score(0, { excluded: true, scoreIfAllowed: 90 }) },
      { date: '2026-12-02', score: score(40) },
      { date: '2026-12-03', score: score(40) },
    ];
    expect(bestDay({ days })!.date).toBe('2026-12-02');
    expect(bestDay({ days: [days[0]!, { date: '2026-12-04', score: score(0, { excluded: true, scoreIfAllowed: 95 }) }] })!.date).toBe('2026-12-04');
    expect(bestDay({ days: [] })).toBeNull();
  });
});
