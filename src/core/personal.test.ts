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
const pisteDay = (r: Ranking) => r.piste['2026-11-29']!;
const splitDay = (r: Ranking) => r.splitboard['2026-11-29']!;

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

  it('leaves lift days alone', () => {
    const r = personalise(ranked([score('far', { mode: 'lift' })], 'lift'), { driveHours: { far: 6 } });
    expect(r.lift['2026-11-29']![0]).toEqual(score('far', { mode: 'lift' }));
  });

  it('gives each user their own view of one shared ranking', () => {
    const shared = ranked([score('praded')]);
    expect(dogDay(personalise(shared, { driveHours: { praded: 1.5 } }))[0]!.excluded).toBe(false);
    expect(dogDay(personalise(shared, { driveHours: { praded: 4 } }))[0]!.excluded).toBe(true);
    expect(dogDay(shared)[0]!.excluded).toBe(false); // the shared ranking itself is untouched
  });
});

describe('personalise: a Piste day is a day trip (#136)', () => {
  const piste = (spotId: string, over: Partial<Score> = {}) =>
    score(spotId, { mode: 'piste', reasons: [avalanche, '95% sun 08:00–12:00', '12 km of pistes, 8 lifts'], ...over });
  const one = (s: Score, hours: number) => pisteDay(personalise(ranked([s], 'piste'), { driveHours: { [s.spotId]: hours } }))[0]!;

  it('costs nothing up to 2.5 h, and nothing without a home base', () => {
    expect(one(piste('near'), 2.5)).toEqual(piste('near'));
    expect(pisteDay(personalise(ranked([piste('near')], 'piste'), { driveHours: {} }))[0]).toEqual(piste('near'));
  });

  it('takes 10 points for each hour beyond, saying so right after the safety notes', () => {
    const s = one(piste('skrzyczne'), 4.5);
    expect(s).toMatchObject({ score: 50, excluded: false });
    expect(s.reasons).toEqual([avalanche, 'about 4.5 h drive: a long day trip', '95% sun 08:00–12:00', '12 km of pistes, 8 lifts']);
    expect(one(piste('a'), 3).score).toBe(65);
    expect(one(piste('a', { score: 15 }), 5).score).toBe(0); // never below 0
  });

  it('takes 5 h, and leaves a spot beyond out with its score kept, so it can still be a near miss', () => {
    expect(one(piste('a'), 5)).toMatchObject({ score: 45, excluded: false });
    const s = one(piste('jasna'), 6);
    expect(s).toMatchObject({ excluded: true, score: 0, scoreIfAllowed: 70, failedRules: 1 });
    expect(s.reasons).toEqual(['about 6 h drive: too far for a day trip', avalanche]);
  });

  it('keeps a day out for a fact as it is, the fact first', () => {
    const noLifts = piste('far', { score: 0, excluded: true, failedRules: 1, facts: 1, reasons: ['no lifts here', avalanche] });
    expect(one(noLifts, 4)).toEqual(noLifts);
    expect(one(noLifts, 6).reasons).toEqual(['no lifts here', 'about 6 h drive: too far for a day trip', avalanche]);
  });

  it('lowers what a day out for a rule could have had, and says why (#137 review)', () => {
    const out = piste('far', { score: 0, excluded: true, scoreIfAllowed: 60, failedRules: 1, reasons: ['some rule', avalanche] });
    expect(one(out, 4)).toEqual({ ...out, scoreIfAllowed: 45, reasons: ['some rule', avalanche, 'about 4 h drive: a long day trip'] });
  });

  it('ranks again after the penalty: a near hill beats a better far resort', () => {
    const r = personalise(ranked([piste('glacier', { score: 79 }), piste('hill', { score: 65 })], 'piste'), { driveHours: { glacier: 4.5, hill: 2 } });
    expect(pisteDay(r).map((x) => [x.spotId, x.score])).toEqual([['hill', 65], ['glacier', 59]]);
  });

  it('uses the Piste limits, not the dog’s', () => {
    expect(one(piste('a'), 3).excluded).toBe(false); // out for a dog day at 3 h
  });
});

describe('personalise: a closer tour comes first (#203)', () => {
  const split = (spotId: string, over: Partial<Score> = {}) =>
    score(spotId, { mode: 'splitboard', reasons: [avalanche, '30 cm new in 72 h', 'sunny 10:00–14:00'], ...over });
  const one = (s: Score, hours: number) => splitDay(personalise(ranked([s], 'splitboard'), { driveHours: { [s.spotId]: hours } }))[0]!;

  it('costs nothing up to 3 h, and nothing without a home base', () => {
    expect(one(split('near'), 3)).toEqual(split('near'));
    expect(splitDay(personalise(ranked([split('near')], 'splitboard'), { driveHours: {} }))[0]).toEqual(split('near'));
  });

  it('takes 10 points for each hour beyond, saying so right after the safety notes', () => {
    const s = one(split('tatry'), 6);
    expect(s).toMatchObject({ score: 40, excluded: false });
    expect(s.reasons).toEqual([avalanche, 'about 6 h drive: a long way for a tour', '30 cm new in 72 h', 'sunny 10:00–14:00']);
  });

  it('never leaves a tour out, however far: at worst it scores 0', () => {
    expect(one(split('alps'), 12)).toMatchObject({ score: 0, excluded: false, scoreIfAllowed: null, failedRules: 0 });
  });

  it('lowers what a day out for a rule could have had, and says why', () => {
    const out = split('far', { score: 0, excluded: true, scoreIfAllowed: 60, failedRules: 1, reasons: ['avalanche danger 4: too high to tour', avalanche] });
    expect(one(out, 5)).toEqual({ ...out, scoreIfAllowed: 40, reasons: ['avalanche danger 4: too high to tour', avalanche, 'about 5 h drive: a long way for a tour'] });
  });

  it('ranks again after the penalty: of two spots with the same snow, the near one first', () => {
    const r = personalise(ranked([split('far', { score: 60 }), split('near', { score: 60 })], 'splitboard'), { driveHours: { far: 6, near: 2 } });
    expect(splitDay(r).map((x) => [x.spotId, x.score])).toEqual([['near', 60], ['far', 30]]);
  });
});
