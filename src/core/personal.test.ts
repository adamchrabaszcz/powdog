import { describe, expect, it } from 'vitest';
import { personalise } from './personal.ts';
import type { Mode, Ranking, Score } from './scoring/index.ts';

// The drive limit (#43), applied per user after the shared scores (#61). Same results as when it sat
// inside dog scoring; now one shared ranking gives each user their own view.

const avalanche = 'avalanche danger 2';
const score = (spotId: string, over: Partial<Score> = {}): Score => ({
  spotId,
  date: '2026-11-29',
  mode: 'dog',
  score: 70,
  excluded: false,
  scoreIfAllowed: null,
  failedRules: 0,
  facts: 0,
  notes: 1,
  confidence: 'high',
  confidenceWhy: null,
  avalancheLevel: 2,
  reasons: [avalanche, '95% sun 08:00–12:00'],
  ...over,
});
const ranked = (scores: Score[], mode: Mode = 'dog') =>
  ({ lift: {}, splitboard: {}, dog: {}, [mode]: { '2026-11-29': scores } }) as Ranking;
const dogDay = (r: Ranking) => r.dog['2026-11-29']!;

describe('personalise: the dog’s drive limit (#43, #61)', () => {
  it('excludes a spot beyond 2.5 h for this user, saying it is an estimate, and keeps it as a possible near miss', () => {
    const [s] = dogDay(personalise(ranked([score('far')]), { driveHours: { far: 3 } }));
    expect(s).toMatchObject({ excluded: true, score: 0, scoreIfAllowed: 70, failedRules: 1 });
    // Out like any other excluded day: the failed rule, then the safety notes; the parts are dropped.
    expect(s!.reasons).toEqual(['about 3 h drive: too far for a dog day', avalanche]);
  });

  it('keeps every safety note when it excludes a day, and only those', () => {
    const thin = score('far', { notes: 2, reasons: [avalanche, 'thin snow: the meadows only, not off-piste', '95% sun 08:00–12:00'] });
    const [s] = dogDay(personalise(ranked([thin]), { driveHours: { far: 3 } }));
    expect(s!.reasons).toEqual(['about 3 h drive: too far for a dog day', avalanche, 'thin snow: the meadows only, not off-piste']);
  });

  it('takes 2.5 h and closer, and every spot when no home base is set', () => {
    expect(dogDay(personalise(ranked([score('a')]), { driveHours: { a: 2.5 } }))[0]!.excluded).toBe(false);
    expect(dogDay(personalise(ranked([score('a')]), { driveHours: {} }))[0]!.excluded).toBe(false);
  });

  it('ranks a near spot above a better far one, which is out', () => {
    const r = personalise(ranked([score('far', { score: 80 }), score('near', { score: 60 })]), { driveHours: { far: 4, near: 1.5 } });
    expect(dogDay(r).map((x) => [x.spotId, x.excluded])).toEqual([['near', false], ['far', true]]);
  });

  it('adds to a day already out where the dog rules checked it, first, and keeps its score without them', () => {
    const cloudy = score('far', { score: 0, excluded: true, scoreIfAllowed: 55, failedRules: 1, reasons: ['70% cloud: not sunny enough', avalanche] });
    const [s] = dogDay(personalise(ranked([cloudy]), { driveHours: { far: 3 } }));
    expect(s).toMatchObject({ failedRules: 2, scoreIfAllowed: 55 });
    expect(s!.reasons).toEqual(['about 3 h drive: too far for a dog day', '70% cloud: not sunny enough', avalanche]);
  });

  it('keeps a day out for a fact out for good, the fact first and the drive second', () => {
    const banned = score('far', { score: 0, excluded: true, scoreIfAllowed: null, failedRules: 1, facts: 1, reasons: ['dogs are not allowed here', avalanche] });
    const [s] = dogDay(personalise(ranked([banned]), { driveHours: { far: 3 } }));
    expect(s!.scoreIfAllowed).toBeNull();
    expect(s!.reasons).toEqual(['dogs are not allowed here', 'about 3 h drive: too far for a dog day', avalanche]);
  });

  it('goes after however many facts scoring put first, not after a fixed one (#66 review)', () => {
    const twoFacts = score('far', {
      score: 0,
      excluded: true,
      scoreIfAllowed: null,
      failedRules: 3,
      facts: 2,
      reasons: ['fact one', 'fact two', '70% cloud: not sunny enough', avalanche],
    });
    const [s] = dogDay(personalise(ranked([twoFacts]), { driveHours: { far: 3 } }));
    expect(s!.reasons).toEqual(['fact one', 'fact two', 'about 3 h drive: too far for a dog day', '70% cloud: not sunny enough', avalanche]);
  });

  it('leaves the other modes alone', () => {
    const r = personalise(ranked([score('far', { mode: 'splitboard' })], 'splitboard'), { driveHours: { far: 6 } });
    expect(r.splitboard['2026-11-29']![0]!.excluded).toBe(false);
  });

  it('gives each user their own view of one shared ranking', () => {
    const shared = ranked([score('praded')]);
    expect(dogDay(personalise(shared, { driveHours: { praded: 1.5 } }))[0]!.excluded).toBe(false);
    expect(dogDay(personalise(shared, { driveHours: { praded: 4 } }))[0]!.excluded).toBe(true);
    expect(dogDay(shared)[0]!.excluded).toBe(false); // the shared ranking itself is untouched
  });
});
