import { describe, expect, it } from 'vitest';
import type { SpotSeries } from '../open-meteo.ts';
import type { Snowpack } from '../snowpack/index.ts';
import type { Ground } from '../spots.ts';
import type { SplitLoop } from '../tours-builds.ts';
import { DEFAULT_SCORING, MODES, type SpotDay, bestWindow, daytimeWeather, isLevelReason, isSafetyNote, localise, rank, scoreDay, withOverrides } from './index.ts';
import { exclude, isNoLevelNote, isNotOutYetNote, note, result, tally } from './parts.ts';

// Fixed days, one rule at a time (AGENTS.md: scoring changes come with a ranking test).

const snowpack = (over: Partial<Snowpack> = {}): Snowpack => ({
  depthCm: 60,
  newSnow24hCm: 0,
  newSnow72hCm: 0,
  newSnowQuality: null,
  surface: 'old',
  flags: { crust: false, newSnowOnCrust: false, rainOnSnow: false, windPacked: false },
  gaps: { temperature: 0, snowfall: 0, rain: 0, wind: 0, cloud: 0 },
  ...over,
});

const day = (id: string, over: Partial<Omit<SpotDay, 'spot'>> & { spot?: Partial<SpotDay['spot']> } = {}): SpotDay => ({
  date: '2026-12-12',
  weekday: 6,
  hoursSinceSnowfall: null,
  avalancheLevel: 2,
  snowSpreadMm: 2,
  modelDepthsCm: [],
  dogWindow: null, // dog mode falls back to the daytime weather; tests set a window where it matters (#42)
  ...over,
  spot: { id, name: id, lifts: true, dogs: 'leash', ground: 'grassy', ...over.spot },
  snowpack: over.snowpack ?? snowpack(),
  // The depth scoring uses follows our snowpack unless a test lifts it with a model's (#55).
  depth: over.depth ?? { cm: (over.snowpack ?? snowpack()).depthCm, source: null },
  daytime: { windMaxKmh: 10, gustMaxKmh: 20, cloudMeanPct: 20, sunMeanPct: 80, tempMinC: -6, tempMaxC: -3, ...over.daytime },
});

const powder = snowpack({ newSnow24hCm: 30, newSnow72hCm: 30, newSnowQuality: 'light', surface: 'powder' });

describe('lift mode', () => {
  it('ranks a fresh light dump above an old base', () => {
    const ranked = rank([day('old-base'), day('dump', { snowpack: powder })], 'lift');
    expect(ranked.map((s) => s.spotId)).toEqual(['dump', 'old-base']);
  });

  it('excludes spots without lifts', () => {
    const s = scoreDay(day('touring-only', { spot: { lifts: false }, snowpack: powder }), 'lift');
    expect(s).toMatchObject({ excluded: true, score: 0, reasons: ['no lifts here', 'avalanche danger 2'] });
  });

  it('marks strong gusts down: lifts may close', () => {
    const calm = scoreDay(day('a', { snowpack: powder }), 'lift');
    const gusty = scoreDay(day('a', { snowpack: powder, daytime: { gustMaxKmh: 70 } as SpotDay['daytime'] }), 'lift');
    expect(gusty.score).toBeLessThan(calm.score);
    expect(gusty.reasons.join(' ')).toMatch(/lifts may close/);
  });

  it('words the light from the sunniest stretch’s sun, the daytime’s without one (#264)', () => {
    const window = { fromHour: 10, toHour: 14, windMaxKmh: 10, gustMaxKmh: 20, cloudMeanPct: 95, tempMinC: -6, tempMaxC: -3 };
    const light = (sunMeanPct: number) => scoreDay(day('a', { snowpack: powder, dogWindow: { ...window, sunMeanPct } }), 'lift').reasons;
    expect(light(70)).toContain('clear'); // 95% total cloud: valley fog under a sunny top
    expect(light(30)).toContain('some cloud');
    expect(light(29)).toContain('overcast, flat light');
    expect(scoreDay(day('a', { snowpack: powder, daytime: { sunMeanPct: 10 } as SpotDay['daytime'] }), 'lift').reasons).toContain('overcast, flat light');
    expect(scoreDay(day('a', { snowpack: powder, dogWindow: { ...window, sunMeanPct: 90 } }), 'lift').score).toBeGreaterThan(
      scoreDay(day('a', { snowpack: powder, dogWindow: { ...window, sunMeanPct: 10 } }), 'lift').score,
    );
  });

  it('gives a weekday a small edge', () => {
    const sat = scoreDay(day('a', { snowpack: powder, weekday: 6 }), 'lift');
    const tue = scoreDay(day('a', { snowpack: powder, weekday: 2 }), 'lift');
    expect(tue.score).toBeGreaterThan(sat.score);
  });
});

describe('splitboard mode', () => {
  it('prefers deep light snow in the sun over the same snow in the clouds', () => {
    const ranked = rank(
      [day('cloudy', { snowpack: powder, daytime: { sunMeanPct: 5 } as SpotDay['daytime'] }), day('sunny', { snowpack: powder })],
      'splitboard',
    );
    expect(ranked[0]!.spotId).toBe('sunny');
  });

  it('scores the sun on the day’s sunniest stretch and names its hours, as the dog does (#264)', () => {
    const morning = { fromHour: 8, toHour: 12, windMaxKmh: 10, gustMaxKmh: 15, cloudMeanPct: 10, sunMeanPct: 90, tempMinC: -8, tempMaxC: -6 };
    // A short December day: no sun at 08:00 or 16:00, so the daytime's mean is low even on a sunny day.
    const short = { daytime: { sunMeanPct: 45 } as SpotDay['daytime'], snowpack: powder };
    const s = scoreDay(day('a', { ...short, dogWindow: morning }), 'splitboard');
    expect(s.reasons).toContain('90% sun 08:00–12:00');
    expect(s.score).toBeGreaterThan(scoreDay(day('a', short), 'splitboard').score);
    expect(scoreDay(day('a', short), 'splitboard').reasons).toContain('45% sun'); // no stretch: the daytime, no hours
  });

  it('marks new snow on a crust down and says why', () => {
    const loaded = snowpack({ ...powder, flags: { crust: true, newSnowOnCrust: true, rainOnSnow: false, windPacked: false } });
    const s = scoreDay(day('a', { snowpack: loaded }), 'splitboard');
    expect(s.score).toBeLessThan(scoreDay(day('a', { snowpack: powder }), 'splitboard').score);
    expect(s.reasons.join(' ')).toMatch(/crust/);
  });

  it('excludes avalanche danger 4 and above', () => {
    expect(scoreDay(day('a', { snowpack: powder, avalancheLevel: 4 }), 'splitboard')).toMatchObject({ excluded: true });
  });

  it('marks level 3 down, and a missing bulletin too, with a reason', () => {
    const two = scoreDay(day('a', { snowpack: powder, avalancheLevel: 2 }), 'splitboard').score;
    expect(scoreDay(day('a', { snowpack: powder, avalancheLevel: 3 }), 'splitboard').score).toBeLessThan(two);
    const missing = scoreDay(day('a', { snowpack: powder, avalancheLevel: 'unknown' }), 'splitboard');
    expect(missing.score).toBeLessThan(two);
    expect(missing.reasons.join(' ')).toMatch(/bulletin not loaded: scored lower/);
    // No bulletin region at all isn't a missing bulletin: the note, no penalty (#213).
    const none = scoreDay(day('a', { snowpack: powder, avalancheLevel: null }), 'splitboard');
    expect(none.score).toBe(two);
    expect(none.reasons.join(' ')).toMatch(/no avalanche bulletin here/);
    expect(none.reasons.join(' ')).not.toMatch(/bulletin not loaded/);
  });
});

describe('dog mode', () => {
  const settled = snowpack({ depthCm: 50, newSnow24hCm: 0, newSnow72hCm: 25, surface: 'old' });
  const good = (id: string, over: Parameters<typeof day>[1] = {}) => day(id, { snowpack: settled, hoursSinceSnowfall: 60, ...over });

  it.each([
    ['dogs banned', { spot: { dogs: 'banned' as const } }, /not allowed/],
    ['avalanche 3', { avalancheLevel: 3 }, /too high for the dog/],
    ['cloudy', { daytime: { sunMeanPct: 30 } as SpotDay['daytime'] }, /^30% sun: not sunny enough$/],
    ['windy', { daytime: { windMaxKmh: 35 } as SpotDay['daytime'] }, /too windy/],
    ['very cold', { daytime: { tempMinC: -20 } as SpotDay['daytime'] }, /too cold/],
    ['no temperature data', { daytime: { tempMinC: null } as SpotDay['daytime'] }, /no temperature data/],
    ['deep fresh snow', { snowpack: powder, hoursSinceSnowfall: 2 }, /too deep for the dog/],
    ['a dusting on bare ground', { snowpack: snowpack({ depthCm: 1, newSnow24hCm: 1, newSnow72hCm: 1, surface: 'none' }), hoursSinceSnowfall: 60 }, /too thin to ride on grassy ground/],
    // 40 cm that stopped 30 h ago: nothing in the last 24 h, but not settled yet either.
    ['a deep storm 30 h ago', { snowpack: snowpack({ depthCm: 60, newSnow24hCm: 0, newSnow72hCm: 40 }), hoursSinceSnowfall: 30 }, /not settled yet/],
  ])('excludes a day that fails a hard rule: %s', (_label, over, reason) => {
    const s = scoreDay(good('a', over), 'dog');
    expect(s.excluded).toBe(true);
    expect(s.reasons[0]).toMatch(reason);
  });

  it('keeps the score a day would have had without the rule, for the closest misses (#54)', () => {
    const cloudy = scoreDay(good('a', { daytime: { sunMeanPct: 30 } as SpotDay['daytime'] }), 'dog');
    expect(cloudy.score).toBe(0);
    expect(cloudy.scoreIfAllowed).toBeGreaterThan(0);
    expect(scoreDay(good('a'), 'dog').scoreIfAllowed).toBeNull(); // not excluded
  });

  it('keeps no such score when the rule is a fact: dogs banned, no lifts (#54)', () => {
    expect(scoreDay(good('a', { spot: { dogs: 'banned' } }), 'dog').scoreIfAllowed).toBeNull();
    expect(scoreDay(day('a', { spot: { lifts: false } }), 'lift').scoreIfAllowed).toBeNull();
    // A fact anywhere among the failed rules wins, even when another rule failed first.
    const both = good('a', { spot: { dogs: 'banned' }, daytime: { sunMeanPct: 30 } as SpotDay['daytime'] });
    expect(scoreDay(both, 'dog').scoreIfAllowed).toBeNull();
  });

  it('puts facts first among the failed rules, whatever order they were checked in, and counts them (#66 review)', () => {
    const t = tally();
    exclude(t, '30% sun: not sunny enough');
    exclude(t, 'dogs are not allowed here', { fact: true });
    note(t, 'avalanche danger 2');
    expect(result(t)).toMatchObject({
      failedRules: 2,
      facts: 1,
      scoreIfAllowed: null,
      reasons: ['dogs are not allowed here', '30% sun: not sunny enough', 'avalanche danger 2'],
    });
    const both = good('a', { spot: { dogs: 'banned' }, daytime: { sunMeanPct: 30 } as SpotDay['daytime'] });
    expect(scoreDay(both, 'dog')).toMatchObject({ facts: 1, failedRules: 2 });
    expect(scoreDay(good('a'), 'dog').facts).toBe(0);
  });

  it('keeps every failed rule, first one first, and counts them (#56 review)', () => {
    const bad = good('a', { daytime: { sunMeanPct: 20, windMaxKmh: 45, tempMinC: -16 } as SpotDay['daytime'] });
    const s = scoreDay(bad, 'dog');
    expect(s.failedRules).toBe(3);
    expect(s.reasons.slice(0, 3)).toEqual(['20% sun: not sunny enough', 'wind 45 km/h: too windy for the dog', '-16 °C: too cold for the dog']);
    expect(s.reasons[3]).toMatch(/avalanche/); // the avalanche note right after the failed rules
    expect(scoreDay(good('a'), 'dog').failedRules).toBe(0);
  });

  it('takes a few cm of light snow on a sunny calm day: shallow suits the dog (#47)', () => {
    const thin = snowpack({ depthCm: 12, newSnow24hCm: 0, newSnow72hCm: 12, newSnowQuality: 'light', surface: 'powder' });
    const s = scoreDay(good('a', { snowpack: thin, hoursSinceSnowfall: 50 }), 'dog');
    expect(s.excluded).toBe(false);
    expect(s.reasons).toContain('snow 12 cm at the top');
  });

  it('ranks a thin base below a deep one on the same day (#47)', () => {
    const thin = snowpack({ depthCm: 12, newSnow72hCm: 12, surface: 'powder' });
    const ranked = rank([good('thin', { snowpack: thin }), good('deep')], 'dog');
    expect(ranked.map((x) => x.spotId)).toEqual(['deep', 'thin']);
    expect(ranked.some((x) => x.excluded)).toBe(false);
  });

  describe('the best sunny stretch, not the daytime average (#42)', () => {
    // Szrenica-like: 47% sun on average, but clear 08:00–12:00 and cloudy after.
    const average = { windMaxKmh: 30, gustMaxKmh: 40, cloudMeanPct: 53, sunMeanPct: 47, tempMinC: -18, tempMaxC: -6 };
    const morning = { fromHour: 8, toHour: 12, windMaxKmh: 10, gustMaxKmh: 15, cloudMeanPct: 10, sunMeanPct: 90, tempMinC: -8, tempMaxC: -6 };
    const clearMorning = good('morning', { daytime: average, dogWindow: morning });

    it('takes a sunny morning with a cloudy afternoon, and names the hours', () => {
      const s = scoreDay(clearMorning, 'dog');
      expect(s.excluded).toBe(false);
      expect(s.reasons).toContain('90% sun 08:00–12:00');
    });

    it('judges wind and cold in the same window: afternoon wind and an early cold dip outside it don’t count', () => {
      expect(scoreDay(good('a', { daytime: average }), 'dog').excluded).toBe(true); // the whole-day numbers fail
      expect(scoreDay(clearMorning, 'dog').reasons.join(' ')).not.toMatch(/too windy|too cold/);
    });

    it('still excludes a day without enough sun, and says even the best stretch was too little (#264: 60% sun)', () => {
      const grey = good('grey', { dogWindow: { ...morning, sunMeanPct: 50 } });
      expect(scoreDay(grey, 'dog').reasons[0]).toBe('50% sun even at its best, 08:00–12:00: not sunny enough');
      expect(scoreDay(good('a', { dogWindow: { ...morning, sunMeanPct: 60 } }), 'dog').excluded).toBe(false);
    });

    it('ranks a clear morning above a day that is a bit cloudy throughout', () => {
      const hazy = good('hazy', { dogWindow: { ...morning, sunMeanPct: 65 } });
      expect(rank([hazy, clearMorning], 'dog').map((x) => x.spotId)).toEqual(['morning', 'hazy']);
    });
  });

  it('allows the same deep storm once it has settled for 48 hours on a base', () => {
    const settledStorm = snowpack({ depthCm: 60, newSnow24hCm: 0, newSnow72hCm: 40 });
    expect(scoreDay(good('a', { snowpack: settledStorm, hoursSinceSnowfall: 50 }), 'dog').excluded).toBe(false);
  });

  it('likes two to three days after a storm best', () => {
    const ranked = rank([good('next-day', { hoursSinceSnowfall: 20 }), good('two-days', { hoursSinceSnowfall: 55 })], 'dog');
    expect(ranked[0]!.spotId).toBe('two-days');
  });

  it('allows a spot without a bulletin region, with the note and no penalty (#213)', () => {
    const s = scoreDay(good('a', { avalancheLevel: null }), 'dog');
    expect(s.excluded).toBe(false);
    expect(s.reasons.join(' ')).toMatch(/no avalanche bulletin here: judge the snowpack yourself/);
    expect(s.reasons.join(' ')).not.toMatch(/gentle terrain/);
  });

  it('refuses to guess the sun: no sun or cloud data excludes', () => {
    const none = scoreDay(good('a', { daytime: { cloudMeanPct: null, sunMeanPct: null } as SpotDay['daytime'] }), 'dog');
    expect(none.excluded).toBe(true);
    expect(none.reasons[0]).toBe('no sun data: can’t confirm a sunny day');
  });

  describe('sun measured in minutes of sun, not total cloud (#264)', () => {
    // Mon 14 Dec 2026, UTC hours 0–23; local (UTC+1) 08:00–16:00 is UTC 07–14. Szrenica-like: a sea of cloud under
    // the top all day, the top in sun 10:00–13:00 and in the cloud 13:00–14:00.
    const times = Array.from({ length: 24 }, (_, i) => new Date(Date.UTC(2026, 11, 14, i)).toISOString());
    const local = localise(times, DEFAULT_SCORING);
    const at = (f: (localHour: number) => number) => times.map((_, i) => f(i + 1));
    const series = (cloud: number, low: number, sunSeconds: ((h: number) => number) | null): SpotSeries => ({
      id: 'szrenica',
      times,
      values: {
        icon_d2: {
          cloud_cover: at(() => cloud),
          cloud_cover_low: at(() => low),
          ...(sunSeconds && { sunshine_duration: at(sunSeconds) }),
          wind_speed_10m: at(() => 10),
          wind_gusts_10m: at(() => 15),
          temperature_2m: at(() => -5),
        },
      },
    });
    const dayOf = (s: SpotSeries) =>
      good('szrenica', {
        date: '2026-12-14',
        daytime: daytimeWeather(s, local, '2026-12-14', DEFAULT_SCORING),
        dogWindow: bestWindow(s, local, '2026-12-14', DEFAULT_SCORING.dog.windowHours, DEFAULT_SCORING),
      });
    // Stamped at each hour's end, as Open-Meteo gives it: 11:00, 12:00 and 13:00 are the hours 10:00–13:00.
    const inversion = (h: number) => (h > 10 && h <= 13 ? 3600 : 0);

    it('lets the dog go on 14 Dec: 95% cloud below, 3 of 4 hours in sun at the top, above the clouds', () => {
      const s = scoreDay(dayOf(series(95, 95, inversion)), 'dog');
      expect(s.excluded).toBe(false);
      expect(s.reasons).toContain('75% sun 09:00–13:00');
      expect(s.reasons).toContain('above the clouds');
    });

    it('ruled the same day out with the old measure: total cloud only', () => {
      const s = scoreDay(dayOf(series(95, 95, null)), 'dog');
      expect(s.excluded).toBe(true);
      expect(s.reasons[0]).toBe('5% sun even at its best, 08:00–12:00: not sunny enough');
    });

    it('lets a day under thin high cloud go too, without saying above the clouds', () => {
      const s = scoreDay(dayOf(series(90, 0, () => 3240)), 'dog');
      expect(s.excluded).toBe(false);
      expect(s.reasons).toContain('90% sun 08:00–12:00');
      expect(s.reasons).not.toContain('above the clouds');
    });

    it('says above the clouds in every mode, as a note that never changes the score', () => {
      const above = dayOf(series(95, 95, inversion));
      const clear = { ...above, dogWindow: { ...above.dogWindow!, lowCloudMeanPct: 0 } };
      for (const mode of MODES) {
        const s = scoreDay(above, mode);
        expect(s.reasons).toContain('above the clouds');
        expect(s.score).toBe(scoreDay(clear, mode).score);
        expect(scoreDay(clear, mode).reasons).not.toContain('above the clouds');
      }
    });
  });
});

describe('avalanche information is never dropped', () => {
  it.each(['lift', 'splitboard', 'dog'] as const)('%s: every score carries the level, and its note comes first', (mode) => {
    const s = scoreDay(day('a', { snowpack: powder, avalancheLevel: 3 }), mode);
    expect(s.avalancheLevel).toBe(3);
    // Right after the failed rules, however many there are (#56 review); first when none failed.
    expect(s.reasons[s.failedRules]).toBe('avalanche danger 3');
  });

  it('keeps the avalanche note on an excluded score', () => {
    const s = scoreDay(day('a', { spot: { lifts: false }, avalancheLevel: 3 }), 'lift');
    expect(s).toMatchObject({ excluded: true, avalancheLevel: 3, reasons: ['no lifts here', 'avalanche danger 3'] });
  });

  it('never says "no bulletin" for a spot whose bulletin just isn’t loaded', () => {
    for (const mode of ['lift', 'splitboard', 'dog'] as const) {
      const s = scoreDay(day('a', { snowpack: powder, avalancheLevel: 'unknown' }), mode);
      expect(s.avalancheLevel).toBe('unknown');
      const reasons = s.reasons.join(' | ');
      expect(reasons).toMatch(/avalanche level not available: check the bulletin/);
      expect(reasons).not.toMatch(/no avalanche bulletin here|no bulletin:/);
    }
  });

  it('ranks a spot with no bulletin region above the same day whose bulletin is missing (#213)', () => {
    const settled = snowpack({ depthCm: 50, newSnow72hCm: 10 });
    const at = (id: string, avalancheLevel: SpotDay['avalancheLevel']) => day(id, { snowpack: settled, hoursSinceSnowfall: 60, avalancheLevel });
    for (const mode of ['splitboard', 'dog'] as const) {
      const none = scoreDay(at('none', null), mode);
      const unknown = scoreDay(at('unknown', 'unknown'), mode);
      expect(unknown.excluded).toBe(false);
      expect(none.score - unknown.score).toBe(10); // noBulletinPenalty, only where a bulletin is expected
      expect(rank([at('unknown', 'unknown'), at('none', null)], mode).map((s) => s.spotId)).toEqual(['none', 'unknown']);
    }
    // Lift is out of scope: the same score either way.
    expect(scoreDay(at('none', null), 'lift').score).toBe(scoreDay(at('unknown', 'unknown'), 'lift').score);
  });

  it('takes no "less certain" off a day whose bulletin isn’t out yet, and says to check it (#206)', () => {
    const settled = snowpack({ depthCm: 50, newSnow72hCm: 10 });
    const at = (over: Parameters<typeof day>[1]) => day('a', { snowpack: settled, hoursSinceSnowfall: 60, avalancheLevel: 'unknown', ...over });
    for (const mode of ['splitboard', 'dog'] as const) {
      const missing = scoreDay(at({}), mode);
      const later = scoreDay(at({ avalancheNotOutYet: true }), mode);
      expect(later.score - missing.score).toBe(10);
      expect(later.avalancheLevel).toBe('unknown');
      expect(later.reasons[0]).toBe('avalanche level not out yet: check the bulletin before going');
      expect(later.reasons.filter(isNotOutYetNote)).toEqual([later.reasons[0]]);
      expect(missing.reasons.some(isNotOutYetNote)).toBe(false);
      expect(later.reasons.join(' | ')).not.toMatch(/bulletin not loaded/);
      // A bulletin that is missing keeps its words and its penalty.
      expect(missing.reasons[0]).toBe('avalanche level not available: check the bulletin before going');
      expect(missing.reasons.join(' | ')).toMatch(mode === 'dog' ? /bulletin not loaded: keep to gentle terrain/ : /bulletin not loaded: scored lower/);
    }
    // Lift has no such penalty: only its words change.
    expect(scoreDay(at({ avalancheNotOutYet: true }), 'lift').score).toBe(scoreDay(at({}), 'lift').score);
    expect(scoreDay(at({ avalancheNotOutYet: true }), 'lift').reasons[0]).toBe('avalanche level not out yet: check the bulletin before going');
  });

  it('takes no penalty off a day whose bulletin is out with no level, and says to read its text (#222)', () => {
    const settled = snowpack({ depthCm: 50, newSnow72hCm: 10 });
    const at = (over: Parameters<typeof day>[1]) => day('a', { snowpack: settled, hoursSinceSnowfall: 60, avalancheLevel: 'unknown', ...over });
    for (const mode of ['splitboard', 'dog'] as const) {
      const none = scoreDay(at({ avalancheLevel: null }), mode);
      const missing = scoreDay(at({}), mode);
      const noLevel = scoreDay(at({ avalancheNoLevel: true }), mode);
      // The same as a spot with no bulletin, 10 above one whose bulletin didn't load.
      expect(noLevel.score).toBe(none.score);
      expect(noLevel.score - missing.score).toBe(10);
      expect(noLevel.avalancheLevel).toBe('unknown');
      expect(noLevel.reasons[0]).toBe('avalanche bulletin out, no level yet: read its text before going');
      expect(noLevel.reasons.filter(isNoLevelNote)).toEqual([noLevel.reasons[0]]);
      expect(noLevel.reasons.some(isNotOutYetNote)).toBe(false);
      expect(noLevel.reasons.join(' | ')).not.toMatch(/bulletin not loaded/);
      expect(missing.reasons.some(isNoLevelNote)).toBe(false);
      // Not out yet keeps its own words.
      expect(scoreDay(at({ avalancheNotOutYet: true }), mode).reasons.some(isNoLevelNote)).toBe(false);
    }
    // Lift has no such penalty: only its words change.
    expect(scoreDay(at({ avalancheNoLevel: true }), 'lift').score).toBe(scoreDay(at({}), 'lift').score);
    expect(scoreDay(at({ avalancheNoLevel: true }), 'lift').reasons[0]).toBe('avalanche bulletin out, no level yet: read its text before going');
  });

  it('says so when there is no bulletin, in every mode', () => {
    for (const mode of ['lift', 'splitboard', 'dog'] as const) {
      const s = scoreDay(day('a', { snowpack: powder, avalancheLevel: null }), mode);
      expect(s.avalancheLevel).toBeNull();
      expect(s.reasons.join(' | ')).toMatch(/no avalanche bulletin here/);
    }
  });

  it('says which reasons are the safety notes, after the failed rules, for every surface to mark (#165 review)', () => {
    const notes = (s: ReturnType<typeof scoreDay>) => s.reasons.filter((_, i) => isSafetyNote(s, i));
    expect(notes(scoreDay(day('a', { snowpack: powder, avalancheLevel: 2 }), 'lift'))).toEqual(['avalanche danger 2']);
    expect(notes(scoreDay(day('a', { spot: { lifts: false }, avalancheLevel: 3 }), 'lift'))).toEqual(['avalanche danger 3']);
    const twoRules = scoreDay(day('a', { spot: { dogs: 'banned' }, daytime: { sunMeanPct: 30 } as SpotDay['daytime'], avalancheLevel: 2 }), 'dog');
    expect(twoRules.failedRules).toBe(2);
    expect(notes(twoRules)).toEqual(['avalanche danger 2']);
  });

  it('lowers a snow mode’s confidence when few short-range runs agree, and says why; Piste’s snow is the resort’s (#102)', () => {
    const at = (runsAgree: SpotDay['runsAgree'], mode: 'lift' | 'piste' = 'lift') =>
      scoreDay(day('a', { snowpack: powder, avalancheLevel: 2, ...(runsAgree !== undefined && { runsAgree }) }), mode);
    const sure = at(undefined);
    expect(at({ agree: 50, runs: 60 }).confidence).toBe(sure.confidence); // 83%: no change
    const few = at({ agree: 20, runs: 60 });
    expect(few.confidence).toBe('low');
    expect(few.confidenceWhy).toContain('20 of 60 runs agree on the snow still to come');
    expect(at({ agree: 30, runs: 60 }).confidence).not.toBe('high'); // 50%: at most medium
    expect(at({ agree: 20, runs: 60 }, 'piste').confidenceWhy ?? '').not.toContain('runs agree');
  });

  it('says which reasons come from the bulletin’s level: the note and a rule it failed, not our own warnings (#190 review)', () => {
    const level = (s: ReturnType<typeof scoreDay>) => s.reasons.filter((_, i) => isLevelReason(s, i));
    expect(level(scoreDay(day('a', { avalancheLevel: 4 }), 'dog'))).toEqual(['avalanche danger 4: too high for the dog', 'avalanche danger 4']);
    expect(level(scoreDay(day('a', { avalancheLevel: 4 }), 'splitboard'))).toEqual(['avalanche danger 4: not a touring day', 'avalanche danger 4']);
    expect(isLevelReason({ failedRules: 1, notes: 1, reasons: ['new snow on a crust: poor bonding, avalanche warning sign', 'avalanche danger 2'] }, 0)).toBe(false);
    // The penalties the level gives too, wherever they sit (#190 review).
    expect(level(scoreDay(day('a', { snowpack: powder, avalancheLevel: 4 }), 'lift'))).toEqual(['avalanche danger 4', 'avalanche danger 4: stay on the pistes']);
    expect(level(scoreDay(day('a', { snowpack: powder, avalancheLevel: 3 }), 'splitboard'))).toEqual(['avalanche danger 3', 'avalanche danger 3: choose low-angle terrain']);
  });
});

describe('ranking and settings', () => {
  it('puts excluded spots last', () => {
    const ranked = rank([day('banned', { spot: { lifts: false } }), day('ok')], 'lift');
    expect(ranked.map((s) => [s.spotId, s.excluded])).toEqual([['ok', false], ['banned', true]]);
  });

  it('reports confidence from the model spread in snow water', () => {
    expect(scoreDay(day('a'), 'lift').confidence).toBe('high');
    expect(scoreDay(day('a', { snowSpreadMm: 12 }), 'lift').confidence).toBe('medium');
    expect(scoreDay(day('a', { snowSpreadMm: 30 }), 'lift').confidence).toBe('low');
    expect(scoreDay(day('a', { snowSpreadMm: null }), 'lift').confidence).toBe('low');
  });

  describe('depth check (#40)', () => {
    const at = (oursCm: number, modelDepthsCm: number[]) => day('a', { snowpack: snowpack({ depthCm: oursCm }), modelDepthsCm });

    it.each([
      ['no model depths: no check', 10, [], 'high'],
      ['models agree with ours', 30, [31, 32, 28], 'high'],
      ['models 10 cm apart', 20, [15, 25], 'medium'],
      ['models 25 cm apart', 20, [5, 30], 'low'],
      ['a model at 0 counts', 12, [0, 18, 15], 'medium'],
      ['ours far from the models that agree', 10, [30, 32, 28], 'medium'],
    ] as const)('%s', (_label, ours, models, expected) => {
      expect(scoreDay(at(ours, [...models]), 'lift').confidence).toBe(expected);
    });

    it('takes the worse of the snowfall spread and the depth check', () => {
      expect(scoreDay(day('a', { snowSpreadMm: 30, modelDepthsCm: [60, 60] }), 'lift').confidence).toBe('low');
      expect(scoreDay(day('a', { snowSpreadMm: 2, modelDepthsCm: [5, 40] }), 'lift').confidence).toBe('low');
    });

    it('says why, in cm, on Sunday 29 Nov at Praděd: ours 9.5 cm, models 17 / 4 / 26 cm', () => {
      const s = scoreDay(at(9.5, [17, 4, 26]), 'lift'); // lift: the ground rule (#41) doesn't exclude thin snow
      expect(s.confidence).toBe('medium');
      expect(s.confidenceWhy).toBe('snow on the ground uncertain: models say 4–26 cm, ours 9.5 cm');
      expect(s.reasons[0]).toMatch(/avalanche/); // the avalanche note stays first
      expect(scoreDay(at(30, [31, 32]), 'lift').confidenceWhy).toBeNull();
    });

    describe('with a trusted model’s depth (#99: ICON-D2)', () => {
      // As spotDays builds a day: the depth used is the deeper of ours and ICON-D2's (#55).
      const at = (ours: number, trusted: number, models: number[]) =>
        day('a', {
          snowpack: snowpack({ depthCm: ours }),
          depth: trusted > ours ? { cm: trusted, source: 'icon_d2' } : { cm: ours, source: null },
          trustedDepthCm: trusted,
          modelDepthsCm: models,
        });

      it.each([
        ['ours agrees with ICON-D2, the others too', 33, 34, [33, 35, 34], 'high'],
        ['ours agrees with ICON-D2, the others far off: capped at medium', 33, 34, [5, 6, 34], 'medium'],
        ['ours 10–25 cm off ICON-D2 (Szrenica, 2 Dec: 12.7 vs 33)', 12.7, 33, [16, 5, 33], 'medium'],
        ['ours 25 cm or more off ICON-D2 (Pec, 2 Dec: 7 vs 34)', 7, 34, [14, 5, 34], 'low'],
        ['ours deeper than ICON-D2 by 25 cm or more', 40, 10, [10, 12], 'low'],
      ] as const)('%s', (_label, ours, trusted, models, expected) => {
        expect(scoreDay(at(ours, trusted, [...models]), 'lift').confidence).toBe(expected);
      });

      it('is lowered where ICON-D2 disagrees with ours, even though the depth used is ICON-D2’s (#113 review)', () => {
        const pec = at(7, 34, [14, 5, 34]);
        expect(pec.depth).toEqual({ cm: 34, source: 'icon_d2' }); // used = trusted: comparing those would always agree
        expect(scoreDay(pec, 'lift').confidence).toBe('low');
        expect(scoreDay(pec, 'lift').confidenceWhy).toBe('snow on the ground uncertain: models say 5–34 cm, ours 7 cm');
      });

      it('rises where ours and ICON-D2 agree, though the global models don’t (the old rule said low)', () => {
        const agree = at(33, 34, [5, 6, 34]);
        expect(scoreDay({ ...agree, trustedDepthCm: null }, 'lift').confidence).toBe('low');
        expect(scoreDay(agree, 'lift').confidence).toBe('medium');
      });

      it('with no trusted depth (outside ICON-D2’s area), counts every model equally, as before', () => {
        expect(scoreDay({ ...at(10, 0, [5, 34]), trustedDepthCm: null }, 'lift').confidence).toBe('low');
      });
    });

    describe('with two trusted depths (#119: ICON-D2 and KNMI)', () => {
      // trustedDepthCm is their mean, trustedSpreadCm how far apart they are, as spotDays builds them.
      const two = (ours: number, d2: number, knmi: number, others: number[]) =>
        day('a', {
          snowpack: snowpack({ depthCm: ours }),
          trustedDepthCm: (d2 + knmi) / 2,
          trustedSpreadCm: Math.abs(d2 - knmi),
          modelDepthsCm: [...others, d2, knmi],
        });

      it.each([
        ['both agree with each other and with ours (Szrenica, 2 Dec: 33 / 28)', 31, 33, 28, [25, 20], 'high'],
        ['they agree, ours 10–25 cm off their mean', 18, 33, 28, [25, 20], 'medium'],
        ['ours on their mean, but they are 10–25 cm apart', 40, 32, 47, [30, 25], 'medium'],
        ['ours on their mean, but they are 25 cm or more apart (Pec, 2 Dec: 34 / 8)', 21, 34, 8, [14, 5], 'low'],
        ['the others 25 cm or more from their mean still cap it at medium', 31, 33, 28, [5, 6], 'medium'],
      ] as const)('%s', (_label, ours, d2, knmi, others, expected) => {
        expect(scoreDay(two(ours, d2, knmi, [...others]), 'lift').confidence).toBe(expected);
      });

      it('still names every model’s range and ours', () => {
        expect(scoreDay(two(21, 34, 8, [14, 5]), 'lift').confidenceWhy).toBe('snow on the ground uncertain: models say 5–34 cm, ours 21 cm');
      });

      it('treats a day built without the spread (one trusted depth) as before', () => {
        const one = day('a', { snowpack: snowpack({ depthCm: 33 }), trustedDepthCm: 34, modelDepthsCm: [33, 34] });
        expect(scoreDay(one, 'lift').confidence).toBe('high');
      });
    });

    describe('with our depth anchored on a station’s reading (#234)', () => {
      const station = { kind: 'station', name: 'Praděd', elevM: 1490, at: '2026-12-12T06:00:00.000Z', source: 'synop', depthCm: 12 } as const;
      const anchored = (ours: number, over: Partial<SpotDay> = {}) =>
        day('a', { snowpack: snowpack({ depthCm: ours }), depth: { cm: ours, source: station }, ...over });

      it('doesn’t lower it for ours being off the models: the reading is the measured depth', () => {
        // Without a trusted depth: ours 40 off the models that agree on 10.
        expect(scoreDay(day('a', { snowpack: snowpack({ depthCm: 50 }), modelDepthsCm: [10, 12] }), 'lift').confidence).toBe('medium');
        expect(scoreDay(anchored(50, { modelDepthsCm: [10, 12] }), 'lift').confidence).toBe('high');
        // With trusted depths: ours 30 off their mean.
        const trusted = { trustedDepthCm: 20, trustedSpreadCm: 2, modelDepthsCm: [19, 21] };
        expect(scoreDay(day('a', { snowpack: snowpack({ depthCm: 50 }), ...trusted }), 'lift').confidence).toBe('low');
        expect(scoreDay(anchored(50, trusted), 'lift').confidence).toBe('high');
      });

      it('still lowers it for the models disagreeing among themselves', () => {
        expect(scoreDay(anchored(50, { modelDepthsCm: [5, 35] }), 'lift').confidence).toBe('low');
        expect(scoreDay(anchored(50, { trustedDepthCm: 20, trustedSpreadCm: 30, modelDepthsCm: [5, 35] }), 'lift').confidence).toBe('low');
        expect(scoreDay(anchored(50, { trustedDepthCm: 20, trustedSpreadCm: 2, modelDepthsCm: [19, 21, 50] }), 'lift').confidence).toBe('medium');
      });

      it('names the station, its reading, the day and the source in the top’s line (#241)', () => {
        expect(scoreDay(anchored(14), 'lift').reasons).toContain('snow 14 cm at the top (run forward from Praděd’s 12 cm, 1490 m, Sat 12 Dec, SYNOP)');
        // Run forward, our depth is a float: whole cm in words.
        expect(scoreDay(anchored(72.2), 'lift').reasons).toContain('snow 72 cm at the top (run forward from Praděd’s 12 cm, 1490 m, Sat 12 Dec, SYNOP)');
      });
    });

    it('never changes the score or the ranking', () => {
      const days = [day('deep', { modelDepthsCm: [0, 60] }), day('thin', { snowpack: snowpack({ depthCm: 20 }) })];
      const withCheck = rank(days, 'lift');
      const without = rank(days.map((d) => ({ ...d, modelDepthsCm: [] })), 'lift');
      expect(withCheck.map((x) => [x.spotId, x.score])).toEqual(without.map((x) => [x.spotId, x.score]));
    });
  });

  it('takes settings, so weights can be tuned without editing code', () => {
    const windy = day('a', { daytime: { windMaxKmh: 30 } as SpotDay['daytime'] });
    expect(scoreDay(windy, 'dog').excluded).toBe(true);
    expect(scoreDay(windy, 'dog', withOverrides({ dog: { gates: { ...withOverrides().dog.gates, maxWindKmh: 40 } } })).excluded).toBe(false);
  });
});

describe('what’s under the snow (#41)', () => {
  // A good settled dog and touring day; only the depth and the ground change.
  const on = (ground: Ground, depthCm: number, lifts = true) =>
    day(ground, { spot: { ground, lifts }, snowpack: snowpack({ depthCm, newSnow72hCm: 0 }), hoursSinceSnowfall: 60 });

  it.each([
    ['grassy', 10],
    ['mixed', 25],
    ['rocky', 50],
    ['glacier', 15],
  ] as const)('%s ground needs %i cm in both touring modes', (ground, min) => {
    for (const mode of ['splitboard', 'dog'] as const) {
      expect(scoreDay(on(ground, min), mode).excluded).toBe(false);
      const below = scoreDay(on(ground, min - 1), mode);
      expect(below.excluded).toBe(true);
      expect(below.reasons[0]).toMatch(/too thin to ride on/);
    }
  });

  it('ranks 12 cm on grassy runs above the same 12 cm on rocky ground, which is out', () => {
    for (const mode of ['splitboard', 'dog'] as const) {
      const ranked = rank([on('rocky', 12), on('grassy', 12)], mode);
      expect(ranked.map((x) => [x.spotId, x.excluded])).toEqual([['grassy', false], ['rocky', true]]);
      expect(ranked[1]!.reasons[0]).toBe('12 cm of snow: too thin to ride on rocky ground');
    }
  });

  it('says thin snow is for the runs only, right after the avalanche note, with the uphill reminder', () => {
    const s = scoreDay(on('grassy', 12), 'splitboard');
    expect(s.reasons[0]).toMatch(/avalanche/);
    expect(s.reasons[1]).toBe('thin snow: the runs only, not off-piste; check the resort’s uphill rules');
    expect(scoreDay(on('grassy', 12, false), 'dog').reasons[1]).toBe('thin snow: the meadows only, not off-piste');
  });

  it('counts its safety notes, so a later step can keep exactly those (#61)', () => {
    expect(scoreDay(on('grassy', 12), 'splitboard').notes).toBe(2); // avalanche + thin snow
    expect(scoreDay(on('grassy', 30), 'splitboard').notes).toBe(1); // avalanche only
  });

  it('says nothing about the ground once there is enough for mixed terrain', () => {
    expect(scoreDay(on('grassy', 30), 'splitboard').reasons.join(' ')).not.toMatch(/thin snow/);
  });

  it('leaves lift mode alone: resorts groom their runs', () => {
    expect(scoreDay(on('rocky', 12), 'lift').excluded).toBe(false);
  });
});

describe('the depth scoring uses (#55)', () => {
  // Sunday 29 Nov 2026 at Praděd: our snowpack 9.5 cm, ICON-D2 26 cm, the resort reported 15–35 cm.
  const thin = snowpack({ depthCm: 9.5, newSnow72hCm: 8, newSnowQuality: 'light', surface: 'powder' });
  const praded = (depth: SpotDay['depth']) =>
    day('praded', { spot: { lifts: false }, snowpack: thin, depth, hoursSinceSnowfall: 50, avalancheLevel: 'unknown' });
  const ours = praded({ cm: 9.5, source: null });
  const lifted = praded({ cm: 26, source: 'icon_d2' });

  it('lets the dog go where ICON-D2’s depth clears the grassy minimum ours doesn’t', () => {
    expect(scoreDay(ours, 'dog').reasons[0]).toBe('9.5 cm of snow: too thin to ride on grassy ground');
    const s = scoreDay(lifted, 'dog');
    expect(s.excluded).toBe(false);
    // Whole cm in words (#234): ours, 9.5, says 10.
    expect(s.reasons).toContain('snow 26 cm at the top (ICON-D2; ours 10)');
  });

  it('ranks the lifted day above the same day on our depth, in every touring mode', () => {
    for (const mode of ['splitboard', 'dog'] as const) {
      const ranked = rank([{ ...ours, spot: { ...ours.spot, id: 'ours' } }, { ...lifted, spot: { ...lifted.spot, id: 'lifted' } }], mode);
      expect(ranked.map((x) => [x.spotId, x.excluded])).toEqual([['lifted', false], ['ours', true]]);
    }
  });

  it('keeps new snow, its quality and the surface from our snowpack', () => {
    const reasons = scoreDay(lifted, 'splitboard').reasons.join(' · ');
    expect(reasons).toContain('8 cm new in 72 h');
    expect(reasons).toContain('new snow is light');
  });

  it('counts a deep model depth as a base for settled deep snow (rule 7)', () => {
    const storm = snowpack({ depthCm: 12, newSnow24hCm: 0, newSnow72hCm: 20 });
    const deepStorm = (depth: SpotDay['depth']) => day('a', { snowpack: storm, depth, hoursSinceSnowfall: 50 });
    expect(scoreDay(deepStorm({ cm: 12, source: null }), 'dog').reasons[0]).toMatch(/not settled yet/);
    expect(scoreDay(deepStorm({ cm: 30, source: 'icon_d2' }), 'dog').excluded).toBe(false);
  });
});

describe('piste mode (#106)', () => {
  const window = { fromHour: 9, toHour: 13, windMaxKmh: 10, gustMaxKmh: 20, cloudMeanPct: 5, sunMeanPct: 95, tempMinC: -6, tempMaxC: -3 };
  const sunny = (id: string, over: Partial<Omit<SpotDay, 'spot'>> = {}) =>
    day(id, { dogWindow: window, daytime: { windMaxKmh: 10, gustMaxKmh: 20, cloudMeanPct: 10, sunMeanPct: 90, tempMinC: -6, tempMaxC: -3 }, weekday: 2, spot: { pisteKm: 50, liftCount: 20 }, ...over });

  it('ranks sunny, cold and calm above cloudy and windy', () => {
    const grey = sunny('grey', { dogWindow: { ...window, sunMeanPct: 10 }, daytime: { windMaxKmh: 45, gustMaxKmh: 45, cloudMeanPct: 95, sunMeanPct: 5, tempMinC: -6, tempMaxC: -3 } });
    const ranked = rank([grey, sunny('bluebird')], 'piste');
    expect(ranked.map((s) => s.spotId)).toEqual(['bluebird', 'grey']);
    expect(ranked[0]!.score).toBeGreaterThanOrEqual(70); // worth an alert, even without a frozen night (#138)
    expect(ranked[1]!.reasons.join(' · ')).toMatch(/overcast, flat light/);
  });

  it('reads visibility from the sunniest stretch’s sun, not the daytime’s cloud (#264)', () => {
    const light = (sunMeanPct: number) => scoreDay(sunny('a', { dogWindow: { ...window, sunMeanPct } }), 'piste').reasons;
    expect(light(30)).toContain('good visibility');
    expect(light(29)).toContain('overcast, flat light');
  });

  it('marks ice after rain down, and says so', () => {
    const icy = sunny('icy', { snowpack: snowpack({ flags: { crust: false, newSnowOnCrust: false, rainOnSnow: true, windPacked: false } }) });
    const s = scoreDay(icy, 'piste');
    expect(s.score).toBeLessThan(scoreDay(sunny('dry'), 'piste').score);
    expect(s.reasons).toContain('rain on the snow, then frost: icy pistes');
  });

  it('keeps the sweet spot: very cold and slushy both score less than firm', () => {
    const at = (tempMinC: number, tempMaxC: number) => scoreDay(sunny('a', { daytime: { windMaxKmh: 10, gustMaxKmh: 20, cloudMeanPct: 10, sunMeanPct: 90, tempMinC, tempMaxC } }), 'piste');
    const firm = at(-6, -3);
    expect(at(-16, -12).score).toBeLessThan(firm.score);
    expect(at(1, 4).score).toBeLessThan(firm.score);
    expect(at(1, 4).reasons.join(' · ')).toMatch(/slushy/);
    expect(firm.reasons).toContain('-6 to -3 °C: firm, grippy snow');
    expect(at(-8.3, -3).reasons).toContain('-8 to -3 °C: firm, grippy snow'); // worded as shown
    expect(at(-9, -3).reasons).toContain('-9 to -3 °C: cold, hard pistes');
  });

  it('gives a little fresh snow a bonus, but not a big snowfall (that is a powder day)', () => {
    const fresh = (cm: number) => scoreDay(sunny('a', { snowpack: snowpack({ newSnow24hCm: cm, newSnow72hCm: cm }) }), 'piste').score;
    expect(fresh(5)).toBeGreaterThan(fresh(0));
    expect(fresh(30)).toBe(fresh(0));
  });

  it('counts the resort’s size with diminishing returns (#132)', () => {
    const at = (pisteKm: number) => scoreDay(sunny(`km-${pisteKm}`, { spot: { pisteKm, liftCount: 10 } } as never), 'piste');
    expect(rank([sunny('small', { spot: { pisteKm: 5 } } as never), sunny('big', { spot: { pisteKm: 45 } } as never)], 'piste').map((s) => s.spotId)).toEqual(['big', 'small']);
    // 5 → 45 km gains far more than 40 → 80 km.
    expect(at(45).score - at(5).score).toBeGreaterThan(at(80).score - at(40).score);
    expect(at(80).score).toBe(at(50).score); // full from 50 km
    expect(at(45).reasons).toContain('45 km of pistes, 10 lifts');
  });

  it('says when a resort’s size is unknown, and gives it no size points', () => {
    const unknown = scoreDay(sunny('new', { spot: {} } as never), 'piste');
    expect(unknown.reasons).toContain('resort size unknown');
    expect(unknown.score).toBeLessThan(scoreDay(sunny('known'), 'piste').score);
  });

  it('never lets size beat a clearly better weather day', () => {
    const smallBluebird = sunny('small', { spot: { pisteKm: 5 } } as never);
    const bigGrey = sunny('big', { dogWindow: { ...window, sunMeanPct: 20 }, daytime: { windMaxKmh: 30, gustMaxKmh: 40, cloudMeanPct: 85, sunMeanPct: 15, tempMinC: -6, tempMaxC: -3 } });
    expect(rank([bigGrey, smallBluebird], 'piste').map((s) => s.spotId)).toEqual(['small', 'big']);
  });

  describe('frost then sun (#138)', () => {
    const FROST = 'frozen overnight, softening in the sun: firm early, best mid-morning';
    const frozen = snowpack({ surface: 'crust', flags: { crust: true, newSnowOnCrust: false, rainOnSnow: false, windPacked: false } });
    const softening = { windMaxKmh: 10, gustMaxKmh: 20, cloudMeanPct: 10, sunMeanPct: 90, tempMinC: -6, tempMaxC: -1 };
    const at = (id: string, over: Partial<Omit<SpotDay, 'spot'>> = {}) => scoreDay(sunny(id, { daytime: softening, ...over }), 'piste');

    it('scores the same sunny day higher after a frozen night, and says why', () => {
      const s = at('a', { snowpack: frozen });
      expect(s.score).toBeGreaterThan(at('a').score);
      expect(s.reasons).toContain(FROST);
    });

    it('gives a side the sun already softened nothing: slush by midday', () => {
      const wet = at('a', { snowpack: snowpack({ surface: 'wet' }) });
      expect(wet.reasons).not.toContain(FROST);
      expect(wet.score).toBe(at('a').score);
    });

    it('needs the sun and a day warm enough to soften it', () => {
      expect(at('a', { snowpack: frozen, dogWindow: { ...window, sunMeanPct: 30 } }).reasons).not.toContain(FROST);
      expect(at('a', { snowpack: frozen, daytime: { ...softening, tempMaxC: -5 } }).reasons).not.toContain(FROST);
    });

    it('grows with the sun, without a step: full at 100% sun, nothing at 50% or less (#139 review, #264)', () => {
      const bonus = (sunMeanPct: number) => {
        const w = { dogWindow: { ...window, sunMeanPct } };
        return at('a', { snowpack: frozen, ...w }).score - at('a', w).score;
      };
      expect([bonus(100), bonus(75), bonus(50), bonus(40)]).toEqual([10, 5, 0, 0]);
      expect(at('a', { snowpack: frozen, dogWindow: { ...window, sunMeanPct: 50 } }).reasons).not.toContain(FROST);
    });

    it('keeps the side that refroze, of a spot’s two, and names it (#68)', () => {
      const side = (exposure: 'N' | 'SE', pack: Snowpack, note: string | null) => sunny('spot', { daytime: softening, snowpack: pack, side: { exposure, note } });
      const best = rank([side('N', snowpack(), 'north side'), side('SE', frozen, 'south-east side: sun crust (flat slopes: old)')], 'piste');
      expect(best).toHaveLength(1);
      expect(best[0]!.reasons).toEqual(expect.arrayContaining(['south-east side: sun crust (flat slopes: old)', FROST]));
    });
  });

  describe('confidence from the sun, not the natural snow (#140)', () => {
    const clouds = (modelSunPct: number[], over: Partial<Omit<SpotDay, 'spot'>> = {}) => scoreDay(sunny('a', { dogWindow: { ...window, modelSunPct }, ...over }), 'piste');

    it('is high when the models agree on the sun', () => {
      expect(clouds([95, 90, 80])).toMatchObject({ confidence: 'high', confidenceWhy: null });
    });

    it('drops when they disagree on the sun share, and says why (#264)', () => {
      expect(clouds([60, 90])).toMatchObject({ confidence: 'medium', confidenceWhy: 'models disagree on the sun: 60–90% sun' });
      expect(clouds([20, 90])).toMatchObject({ confidence: 'low', confidenceWhy: 'models disagree on the sun: 20–90% sun' });
    });

    it('is low with one model or none: nothing to check against', () => {
      expect(clouds([90])).toMatchObject({ confidence: 'low', confidenceWhy: 'too few models for the sun to be sure' });
      expect(scoreDay(sunny('a', { dogWindow: null }), 'piste').confidence).toBe('low');
    });

    it('ignores the natural-snow depth check, which still counts for the powder modes', () => {
      const disagree = { modelDepthsCm: [5, 40] };
      expect(clouds([95, 90], disagree)).toMatchObject({ confidence: 'high', confidenceWhy: null });
      expect(scoreDay(sunny('a', disagree), 'lift').confidence).toBe('low');
    });

    it('still counts the snowfall spread: fresh snow and ice depend on it', () => {
      expect(clouds([95, 90], { snowSpreadMm: 30 }).confidence).toBe('low');
    });
  });

  it('excludes spots without lifts, and never rules a spot out for thin natural snow', () => {
    expect(scoreDay(sunny('touring', { spot: { lifts: false } } as never), 'piste')).toMatchObject({ excluded: true, reasons: ['no lifts here', 'avalanche danger 2'] });
    const thin = scoreDay(sunny('thin', { snowpack: snowpack({ depthCm: 0 }) }), 'piste');
    expect(thin.excluded).toBe(false);
    expect(thin.reasons).toContain('check which pistes and lifts are open');
  });
});

describe('the modelled loops in splitboard and dog (#340, ADR 0024)', () => {
  const loop = (over: Partial<SplitLoop> = {}): SplitLoop => ({ steepestDeg: 25, aspects: ['N'], dogBan: false, startM: 900, topM: 1400, ...over });
  const toured = (...split: SplitLoop[]) => ({ tours: { split } });
  const settled = snowpack({ depthCm: 50, newSnow24hCm: 0, newSnow72hCm: 25, surface: 'old' });
  const dogDay = (id: string, over: Parameters<typeof day>[1] = {}) => day(id, { snowpack: settled, hoursSinceSnowfall: 60, ...over });
  const toursLines = (reasons: string[]) => reasons.filter((r) => /modelled/.test(r));

  it('changes nothing without loops: the same score and reasons as before, in both modes', () => {
    for (const [mode, d] of [['splitboard', day('a', { snowpack: powder, avalancheLevel: 3 })], ['dog', dogDay('a')]] as const) {
      const before = scoreDay(d, mode);
      expect(scoreDay({ ...d, tours: { split: [] } }, mode)).toEqual(before);
      expect(toursLines(before.reasons)).toEqual([]);
    }
    // the lift and piste modes never read them
    expect(scoreDay(day('a', { snowpack: powder, ...toured(loop()) }), 'lift')).toEqual(scoreDay(day('a', { snowpack: powder }), 'lift'));
  });

  describe('splitboard', () => {
    const split = (over: Parameters<typeof day>[1]) => scoreDay(day('a', { snowpack: powder, ...over }), 'splitboard');

    it('at level 3, marks a spot down where every loop reaches 30°, the level’s own penalty and note kept', () => {
      const steep = split({ avalancheLevel: 3, ...toured(loop({ steepestDeg: 30 }), loop({ steepestDeg: 38 })) });
      const gentle = split({ avalancheLevel: 3, ...toured(loop({ steepestDeg: 30 }), loop({ steepestDeg: 25 })) });
      expect(gentle.score - steep.score).toBe(10);
      expect(steep.reasons).toContain('every modelled loop here reaches 30°');
      expect(gentle.reasons).not.toContain('every modelled loop here reaches 30°');
      expect(steep.reasons[0]).toBe('avalanche danger 3');
      expect(steep.reasons).toContain('avalanche danger 3: choose low-angle terrain');
      // never softer: with a gentle loop the level's penalty still costs what it cost without loops
      expect(gentle.score).toBe(split({ avalancheLevel: 3 }).score);
    });

    it('takes the setting’s angle, and is off at level 2 and without a known level', () => {
      expect(split({ avalancheLevel: 2, ...toured(loop({ steepestDeg: 38 })) }).score).toBe(split({ avalancheLevel: 2, ...toured(loop()) }).score);
      expect(split({ avalancheLevel: 'unknown', ...toured(loop({ steepestDeg: 38 })) }).reasons).not.toContain('every modelled loop here reaches 30°');
      const tuned = withOverrides({ splitboard: { tours: { ...DEFAULT_SCORING.splitboard.tours, steepDeg: 35 } } });
      expect(scoreDay(day('a', { snowpack: powder, avalancheLevel: 3, ...toured(loop({ steepestDeg: 38 })) }), 'splitboard', tuned).reasons).toContain('every modelled loop here reaches 35°');
    });

    it('adds a little for a loop down the day’s side, only where the spot has sides to choose', () => {
      const south = { side: { exposure: 'S' as const, note: null }, spot: { sides: 2 } };
      const down = split({ ...south, ...toured(loop({ aspects: ['N'] }), loop({ aspects: ['SW', 'S'] })) });
      const other = split({ ...south, ...toured(loop({ aspects: ['N', 'NE'] })) });
      expect(down.score - other.score).toBe(5);
      expect(down.reasons).toContain('a modelled loop down this side');
      expect(other.reasons).not.toContain('a modelled loop down this side');
      expect(other.score).toBe(split(south).score);
      // open slopes, one side, or no side: it would tell nothing apart, so no bonus
      for (const over of [
        { side: { exposure: 'flat' as const, note: null }, spot: { sides: 2 } },
        { side: { exposure: 'S' as const, note: null }, spot: { sides: 1 } },
        { side: { exposure: 'S' as const, note: null } },
        {},
      ]) {
        const s = split({ ...over, ...toured(loop({ aspects: ['N', 'S'] })) });
        expect(s.reasons, JSON.stringify(over)).not.toContain('a modelled loop down this side');
        expect(s.score, JSON.stringify(over)).toBe(split(over).score);
      }
    });
  });

  describe('dog', () => {
    it('marks a spot down, not out, where every loop crosses a zone that bans dogs', () => {
      const banned = scoreDay(dogDay('a', toured(loop({ dogBan: true }), loop({ dogBan: true, steepestDeg: 20 }))), 'dog');
      const plain = scoreDay(dogDay('a'), 'dog');
      expect(banned.excluded).toBe(false);
      expect(plain.score - banned.score).toBe(20);
      expect(banned.reasons).toContain('every modelled loop crosses a park zone where dogs are banned');
      expect(banned.reasons).not.toContain('a gentle modelled loop');
    });

    it('adds a little for a gentle loop without a ban; a steep one or a banned one doesn’t count', () => {
      const plain = scoreDay(dogDay('a'), 'dog');
      const gentle = scoreDay(dogDay('a', toured(loop({ dogBan: true, steepestDeg: 20 }), loop({ steepestDeg: 29 }))), 'dog');
      expect(gentle.score - plain.score).toBe(5);
      expect(gentle.reasons).toContain('a gentle modelled loop');
      const steep = scoreDay(dogDay('a', toured(loop({ dogBan: true, steepestDeg: 20 }), loop({ steepestDeg: 30 }))), 'dog');
      expect(steep.score).toBe(plain.score);
      expect(toursLines(steep.reasons)).toEqual([]);
    });

    it('says nothing of the loops’ zones where the spot’s own rule bans dogs', () => {
      const out = scoreDay(dogDay('a', { spot: { dogs: 'banned' }, ...toured(loop({ dogBan: true })) }), 'dog');
      expect(out.reasons[0]).toBe('dogs are not allowed here');
      expect(toursLines(out.reasons)).toEqual([]);
    });
  });

  describe('the snow at the loops’ top and start, both modes', () => {
    // 0 cm at the base (800 m) to 60 cm at the top (1400 m): 10 cm, grassy ground's minimum, at 900 m
    const slope = { snowpack: snowpack({ ...powder, depthCm: 60 }), base: { heightM: 800, depthCm: 0 }, spot: { topM: 1400 } };
    const both = (over: Parameters<typeof day>[1]) =>
      [scoreDay(day('a', { ...slope, ...over }), 'splitboard'), scoreDay(day('a', { ...slope, hoursSinceSnowfall: 60, ...over, snowpack: snowpack({ ...settled, depthCm: 60 }) }), 'dog')];

    it('marks a spot down whose loops start below the snow, naming the best start', () => {
      for (const s of both(toured(loop({ startM: 850 }), loop({ startM: 830 })))) {
        expect(s.reasons).toContain('5 cm at the modelled loops’ start, 850 m: carry the board higher');
      }
      const [inSnow, below] = [both(toured(loop({ startM: 1000 }))), both(toured(loop({ startM: 850 })))];
      expect(inSnow[0]!.score - below[0]!.score).toBe(10);
      expect(inSnow[1]!.score - below[1]!.score).toBe(10);
      // one loop starting in snow is enough
      for (const s of both(toured(loop({ startM: 850 }), loop({ startM: 1000 })))) expect(s.reasons.join(' ')).not.toMatch(/carry the board/);
    });

    it('marks a spot down whose loops all top out under the snow, naming the highest top', () => {
      for (const s of both(toured(loop({ startM: 800, topM: 880 }), loop({ startM: 800, topM: 860 })))) {
        expect(s.reasons).toContain('the modelled loops top out at 880 m with 8 cm');
        expect(s.reasons.join(' ')).not.toMatch(/carry the board/);
      }
      // a rideable loop's start only counts: the low loop's isn't named
      const [split] = both(toured(loop({ startM: 800, topM: 880 }), loop({ startM: 1000, topM: 1400 })));
      expect(toursLines(split!.reasons).filter((r) => /top out|carry/.test(r))).toEqual([]);
    });

    it('holds the line at its ends, and without a base or a top height takes the top’s depth everywhere', () => {
      const [aboveTop] = both(toured(loop({ startM: 1000, topM: 1600 })));
      expect(aboveTop!.reasons.join(' ')).not.toMatch(/top out|carry/);
      const low = toured(loop({ startM: 600, topM: 700 }));
      const noBase = { snowpack: slope.snowpack, spot: slope.spot, ...low };
      const noTop = { snowpack: slope.snowpack, base: slope.base, ...low };
      for (const over of [noBase, noTop]) expect(scoreDay(day('a', over), 'splitboard').reasons.join(' ')).not.toMatch(/top out|carry/);
      expect(scoreDay(day('a', { ...slope, ...low }), 'splitboard').reasons).toContain('the modelled loops top out at 700 m with 0 cm');
    });

    it('leaves it to the ground rule when the top itself is too thin', () => {
      const thin = scoreDay(day('a', { ...slope, snowpack: snowpack({ depthCm: 5 }), ...toured(loop({ startM: 850 })) }), 'splitboard');
      expect(thin.excluded).toBe(true);
      const without = scoreDay(day('a', { ...slope, snowpack: snowpack({ depthCm: 5 }) }), 'splitboard');
      expect(thin.scoreIfAllowed).toBe(without.scoreIfAllowed); // no snow-at-the-ends penalty
    });
  });

  it('ranks spots of the same weather by their loops (the fixed ranking test)', () => {
    // level 3: Steep's loops all reach 30°, Gentle has a 25° one; without loops the two tie
    const level3 = { snowpack: powder, avalancheLevel: 3 };
    const [a, b] = rank([day('steep', level3), day('gentle', level3)], 'splitboard');
    expect(a!.score).toBe(b!.score);
    const touring = rank([day('steep', { ...level3, ...toured(loop({ steepestDeg: 32 }), loop({ steepestDeg: 41 })) }), day('gentle', { ...level3, ...toured(loop({ steepestDeg: 32 }), loop({ steepestDeg: 25 })) })], 'splitboard');
    expect(touring.map((s) => s.spotId)).toEqual(['gentle', 'steep']);
    // the dog: every loop of Banned crosses a zone that bans dogs
    const dogs = rank([dogDay('banned', toured(loop({ dogBan: true }))), dogDay('open', toured(loop({ steepestDeg: 32 })))], 'dog');
    expect(dogs.map((s) => s.spotId)).toEqual(['open', 'banned']);
    // Low's loops start below the snow line, High's in snow
    const slope = { snowpack: snowpack({ ...powder, depthCm: 60 }), base: { heightM: 800, depthCm: 0 }, spot: { topM: 1400 } };
    const snowLine = rank([day('low', { ...slope, ...toured(loop({ startM: 820 })) }), day('high', { ...slope, ...toured(loop({ startM: 1100 })) })], 'splitboard');
    expect(snowLine.map((s) => s.spotId)).toEqual(['high', 'low']);
  });

  it('ranks a one-sided spot with loops level with the same spot without a build: coverage isn’t conditions', () => {
    // one side (S), loops down it, not all steep, snow everywhere: nothing the loops tell apart
    const oneSide = { snowpack: powder, avalancheLevel: 3, side: { exposure: 'S' as const, note: null }, spot: { sides: 1 } };
    const ranked = rank([day('built', { ...oneSide, ...toured(loop({ aspects: ['S'] }), loop({ steepestDeg: 33, aspects: ['S'] })) }), day('unbuilt', oneSide)], 'splitboard');
    const [built, unbuilt] = ['built', 'unbuilt'].map((id) => ranked.find((s) => s.spotId === id)!);
    expect(built!.score).toBe(unbuilt!.score);
    expect(toursLines(built!.reasons)).toEqual([]);
  });
});
