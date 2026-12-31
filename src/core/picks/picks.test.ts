import { describe, expect, it } from 'vitest';
import catalogueJson from '../../../config/spots.json' with { type: 'json' };
import { type AvalancheReading, type AvalancheTable, parseBulletins, readingFor } from '../avalanche.ts';
import pl from '../fixtures/eaws-pl-2026-12-06.json' with { type: 'json' };
import fixture from '../fixtures/open-meteo-forecast-past.json' with { type: 'json' };
import type { LiftStatus, LiftStatusTable } from '../lift-status.ts';
import { type ForecastQuery, type SpotSeries, parseForecast } from '../open-meteo.ts';
import { type Score, type ScoringSettings, localise, DEFAULT_SCORING, rank, scoreDay, snowSpreadMm, withOverrides, withStandIns } from '../scoring/index.ts';
import { isNoLevelNote, isNotOutYetNote } from '../scoring/parts.ts';
import type { Catalogue, Spot } from '../spots.ts';
import type { StationPick, StationPicks } from '../stations.ts';
import {
  hourOf,
  sideAnchorCm,
  stationAnchor,
  PICKS_MODELS,
  PICKS_PAST_DAYS,
  PICKS_VARIABLES,
  avalancheFor,
  basePointQuery,
  firstScoredDate,
  forecastDates,
  formatPicks,
  nearMisses,
  nearbyPicks,
  hoursSinceSnowfall,
  liftedDepth,
  modelDepthsCm,
  trustedDepthCm,
  picks,
  picksDepthQuery,
  picksQuery,
  snowWaterFallbacks,
  spotDays,
  withOurSplit,
  withSnowWater,
  withoutIgnoredDepths,
} from './index.ts';
import { summariseProblems, whyNothing } from './summary.ts';

// The whole pipeline on a real response recorded on 2026-11-28 (5 past days, 3 forecast days)
// for Praděd and Kasprowy Wierch: no network in tests.
const { spots } = catalogueJson as Catalogue;
const two = spots.filter((s) => s.id === 'praded' || s.id === 'kasprowy-wierch');
// Two grassy spots for the made-up weather below, so what's under the snow (#41) doesn't decide the ranking.
const grassyPair = spots.filter((s) => s.id === 'praded' || s.id === 'szrenica');
// Recorded with the models of the time (before #104: ECMWF at 0.25°, no DMI), so it's read with those.
const query: ForecastQuery = { ...picksQuery(two), pastDays: 5, models: ['ecmwf_ifs025', 'gfs_seamless', 'icon_d2'] };
const { series, problems, coverage } = parseForecast(fixture, query);
const NOW = '2026-11-28T11:00:00Z';

describe('picksQuery', () => {
  it('asks for every spot at its summit, with past days the confidence and snowpack need', () => {
    const q = picksQuery(spots);
    expect(q.locations).toHaveLength(spots.length);
    expect(q.locations[0]!.elevationM).toBe(spots[0]!.topElevationM);
    expect(q.pastDays).toBeGreaterThanOrEqual(3); // #37 review: the 72 h before 08:00 of day 1
    expect(q.models).toEqual(PICKS_MODELS);
    expect(q.variables).toEqual(PICKS_VARIABLES);
    expect(PICKS_PAST_DAYS).toBeLessThanOrEqual(92);
  });
});

describe('spotDays on real data', () => {
  const praded = series.find((s) => s.id === 'praded')!;
  const dates = forecastDates(localise(praded.times, DEFAULT_SCORING), NOW, 3);
  const days = spotDays(two.find((s) => s.id === 'praded')!, praded, dates);

  it('covers today and the next two days, once per side Praděd is ridden on (#68)', () => {
    expect(dates).toEqual(['2026-11-28', '2026-11-29', '2026-11-30']);
    expect(days.map((d) => `${d.date} ${d.side?.exposure}`)).toEqual(dates.flatMap((date) => [`${date} NE`, `${date} S`]));
  });

  it('gives day 1 a real confidence spread, thanks to the past days (#37 review)', () => {
    expect(days[0]!.snowSpreadMm).not.toBeNull();
  });

  it('builds the snowpack and weather for each day', () => {
    for (const d of days) {
      expect(d.snowpack.depthCm).toBeGreaterThanOrEqual(0);
      expect(d.daytime.windMaxKmh).not.toBeNull();
      expect(d.weekday).toBeGreaterThanOrEqual(0);
    }
  });

  it('says a bulletin is not loaded yet, never that there is none, for a spot that has one', () => {
    expect(days[0]!.avalancheLevel).toBe('unknown');
    expect(avalancheFor(spots.find((s) => s.id === 'pilsko')!)).toBeNull();
  });
});

describe('modelDepthsCm (#40)', () => {
  it("takes each model's snow depth at that hour in cm, keeps a 0 and leaves out a missing value", () => {
    const s: SpotSeries = {
      id: 'x',
      times: ['2026-11-29T06:00Z', '2026-11-29T07:00Z'],
      values: {
        ecmwf_ifs025: { snow_depth: [0.1, 0] },
        gfs_seamless: { snow_depth: [0.04, 0.04] },
        icon_d2: { snow_depth: [0.26, null] },
      },
    };
    expect(modelDepthsCm(s, 0)).toEqual([10, 4, 26]);
    expect(modelDepthsCm(s, 1)).toEqual([0, 4]);
  });

  it('asks for snow depth in the one picks request', () => {
    expect(PICKS_VARIABLES).toContain('snow_depth');
  });

  it('asks for the minutes of sun and the low cloud in the main request only, not the depth or base ones (#264)', () => {
    expect(PICKS_VARIABLES).toEqual(expect.arrayContaining(['sunshine_duration', 'cloud_cover_low']));
    for (const q of [picksDepthQuery(spots), basePointQuery(spots)]) {
      expect(q.variables).not.toContain('sunshine_duration');
      expect(q.variables).not.toContain('cloud_cover_low');
    }
  });

  it('gives the trusted model’s depth, carried past its horizon with our change, or null without one (#99)', () => {
    const s: SpotSeries = {
      id: 'x',
      times: ['2026-12-05T06:00Z', '2026-12-05T07:00Z', '2026-12-05T08:00Z'],
      values: { icon_d2: { snow_depth: [0.3, null, null] }, gfs_seamless: { snow_depth: [0.05, 0.05, 0.05] } },
    };
    const ours = [10, 12, 13];
    expect(trustedDepthCm(s, 0, (i) => ours[i]!)).toBe(30);
    expect(trustedDepthCm(s, 2, (i) => ours[i]!)).toBe(33); // 30 cm at its last hour, plus our 3 cm since
    expect(trustedDepthCm({ ...s, values: { gfs_seamless: s.values.gfs_seamless! } }, 0, (i) => ours[i]!)).toBeNull();
  });

  it('trusts and lifts from ICON-EU’s depth, named as ICON-EU, only where ICON-D2 has none (#114)', () => {
    const times = ['2026-12-05T06:00Z', '2026-12-05T07:00Z', '2026-12-05T08:00Z'];
    const ours = [10, 12, 13];
    const eu = { snow_depth: [0.12, 0.12, 0.12] };
    const outside = withStandIns({ id: 'jasna-chopok', times, values: { gfs_seamless: { snow_depth: [0.05, 0.05, 0.05] }, icon_eu: eu } }, DEFAULT_SCORING);
    expect(trustedDepthCm(outside, 2, (i) => ours[i]!)).toBe(12);
    expect(liftedDepth(outside, 2, (i) => ours[i]!)).toEqual({ cm: 13, source: null }); // ours is deeper
    expect(liftedDepth(outside, 0, (i) => ours[i]!)).toEqual({ cm: 12, source: 'icon_eu' });
    // Inside ICON-D2's area its depth is carried past its horizon, never swapped for ICON-EU's 12 cm.
    const inside = withStandIns({ id: 'szrenica', times, values: { icon_d2: { snow_depth: [0.3, null, null] }, icon_eu: eu } }, DEFAULT_SCORING);
    expect(trustedDepthCm(inside, 2, (i) => ours[i]!)).toBe(33);
    expect(liftedDepth(inside, 2, (i) => ours[i]!)).toEqual({ cm: 33, source: 'icon_d2' });
  });

  it('scores a spot outside ICON-D2’s area with ICON-EU in its place: its depth used and trusted (#114 review)', () => {
    // Jasná, 4 dry days: ECMWF and GFS say 10 cm on the ground, ICON-EU 30 cm, so our snowpack stays near 0.
    const jasna = spots.find((s) => s.id === 'jasna-chopok')!;
    const times = Array.from({ length: 96 }, (_, i) => new Date(Date.UTC(2026, 11, 1, i)).toISOString().replace(':00.000Z', 'Z'));
    const model = (depthM: number) => ({
      temperature_2m: times.map(() => -5),
      snowfall_water_equivalent: times.map(() => 0),
      rain: times.map(() => 0),
      wind_speed_10m: times.map(() => 10),
      wind_gusts_10m: times.map(() => 20),
      cloud_cover: times.map(() => 20),
      snow_depth: times.map(() => depthM),
    });
    const withEu: SpotSeries = { id: jasna.id, times, values: { ecmwf_ifs: model(0.1), gfs_seamless: model(0.1), icon_eu: model(0.3) } };
    const withoutEu: SpotSeries = { ...withEu, values: { ecmwf_ifs: model(0.1), gfs_seamless: model(0.1) } };
    const day = (series: SpotSeries) => spotDays(jasna, series, ['2026-12-04'])[0]!;

    const now = day(withEu);
    expect(now.depth).toEqual({ cm: 30, source: 'icon_eu' });
    expect(now.trustedDepthCm).toBe(30);
    const score = scoreDay(now, 'lift');
    expect(score.confidence).toBe('low'); // ours is 25 cm or more from ICON-EU's depth
    expect(score.confidenceWhy).toMatch(/models say 10–30 cm, ours \d+(\.\d)? cm/);

    const before = day(withoutEu);
    expect(before.depth.source).toBeNull();
    expect(before.trustedDepthCm).toBeNull();
    expect(scoreDay(before, 'lift').confidence).toBe('high'); // the models agree, ours near their 10 cm
  });

  describe('the short-range runs’ agreement (#102)', () => {
    const times = Array.from({ length: 96 }, (_, i) => new Date(Date.UTC(2026, 11, 1, i)).toISOString().replace(':00.000Z', 'Z'));
    const dry = { temperature_2m: times.map(() => -5), snowfall_water_equivalent: times.map(() => 0), rain: times.map(() => 0), cloud_cover: times.map(() => 20) };
    const series = { id: 'praded', times, values: { ecmwf_ifs: dry, icon_d2: dry } };
    const praded = spots.find((s) => s.id === 'praded')!;
    const from = Date.UTC(2026, 11, 1);
    // 12 runs: 10 dry like the models, 2 snowing 1 cm an hour.
    const runs = [...Array.from({ length: 10 }, () => ({ from, cm: times.map(() => 0) })), ...Array.from({ length: 2 }, () => ({ from, cm: times.map(() => 1) }))];
    const now = Date.UTC(2026, 11, 3, 7); // Thu 08:00 in Warsaw

    it('counts only the snow still to fall up to the morning, against the models’ same hours', () => {
      const days = spotDays(praded, series, ['2026-12-03', '2026-12-04'], undefined, undefined, { runs, now });
      // One day per slope: the same agreement on each.
      const thu = days.find((d) => d.date === '2026-12-03');
      const fri = days.find((d) => d.date === '2026-12-04');
      expect(thu!.runsAgree).toBeNull(); // Thursday's morning has passed: nothing left to fall in its window
      expect(fri!.runsAgree).toEqual({ agree: 10, runs: 12 }); // 24 h to Friday 08:00: the two snowy runs bring 24 cm
    });

    it('has no say without the runs', () => {
      expect(spotDays(praded, series, ['2026-12-04'])[0]!.runsAgree).toBeUndefined();
    });
  });

  describe('one conversion of snow water to cm, in the snowpack too (#193)', () => {
    // Fixed weather: four days, snow only in the 24 h before Friday 08:00 (Warsaw). Two lift spots, same ground.
    const times = Array.from({ length: 96 }, (_, i) => new Date(Date.UTC(2026, 11, 1, i)).toISOString().replace(':00.000Z', 'Z'));
    const snowing = (i: number) => i >= 55 && i < 79; // Thu 08:00 to Fri 08:00 local
    const model = (mmPerHour: number, tempC: number) => ({
      temperature_2m: times.map(() => tempC),
      snowfall_water_equivalent: times.map((_, i) => (snowing(i) ? mmPerHour : 0)),
      rain: times.map(() => 0),
      wind_speed_10m: times.map(() => 10),
      cloud_cover: times.map(() => 20),
      snow_depth: times.map(() => 0.5),
    });
    const [a, b] = spots.filter((s) => s.lifts).slice(0, 2) as [Spot, Spot];
    // A: the models disagree, ICON-D2 wet near 0 °C, ECMWF dry and cold. B: both 0.9 mm an hour at −6 °C.
    const seriesA: SpotSeries = { id: a.id, times, values: { icon_d2: model(2, -1), ecmwf_ifs: model(0.2, -12) } };
    const seriesB: SpotSeries = { id: b.id, times, values: { icon_d2: model(0.9, -6), ecmwf_ifs: model(0.9, -6) } };
    const friday = (spot: Spot, series: SpotSeries) => spotDays({ ...spot, exposure: ['flat'] }, series, ['2026-12-04'])[0]!;

    it('keeps each spot’s new snow between its models’ own, and so ranks the steady snow above the split one', () => {
      const [dayA, dayB] = [friday(a, seriesA), friday(b, seriesB)];
      // A: ICON-D2's 2 mm at −1 °C is 1.1 cm an hour, ECMWF's 0.2 mm at −12 °C 0.33; ICON-D2 counts twice: about 20 cm.
      // Blending first (1.4 mm at the mean −6.5 °C) made it about 42 cm, more than either model gives.
      expect(dayA.snowpack.newSnow24hCm).toBeGreaterThan(18);
      expect(dayA.snowpack.newSnow24hCm).toBeLessThan(24);
      // B: 0.9 mm at −6 °C in both, 27 cm either way.
      expect(dayB.snowpack.newSnow24hCm).toBeGreaterThan(dayA.snowpack.newSnow24hCm);
      // The ranking follows: B's steady snow first (before, A's inflated 42 cm led).
      const ranked = rank([dayA, dayB], 'lift');
      expect(ranked.map((s) => s.spotId)).toEqual([b.id, a.id]);
    });
  });

  describe('KNMI as a second trusted depth (#119)', () => {
    const times = Array.from({ length: 96 }, (_, i) => new Date(Date.UTC(2026, 11, 1, i)).toISOString().replace(':00.000Z', 'Z'));
    const model = (depthM: number) => ({
      temperature_2m: times.map(() => -5),
      snowfall_water_equivalent: times.map(() => 0),
      rain: times.map(() => 0),
      wind_speed_10m: times.map(() => 10),
      wind_gusts_10m: times.map(() => 20),
      cloud_cover: times.map(() => 20),
      snow_depth: times.map(() => depthM),
    });
    // 2 Dec at Kitzsteinhorn: ICON-D2 39 cm, KNMI 137 cm (its glacier cells keep snow through the summer).
    const values = {
      ecmwf_ifs: model(0.43),
      gfs_seamless: model(0.24),
      icon_d2: model(0.39),
      knmi_harmonie_arome_europe: { snow_depth: times.map(() => 1.37) },
    };
    const on = (id: string) => spotDays(spots.find((s) => s.id === id)!, { id, times, values }, ['2026-12-04'])[0]!;

    it('trusts ICON-D2 and KNMI together: their mean, and how far apart they are', () => {
      const day = on('szrenica'); // grassy
      expect(day.trustedDepthCm).toBe(88);
      expect(day.trustedSpreadCm).toBe(98);
      expect(day.modelDepthsCm).toContain(137);
      expect(scoreDay(day, 'lift').confidence).toBe('low');
    });

    it('leaves KNMI’s depth out on glacier ground, in scoring only', () => {
      const day = on('kitzsteinhorn');
      expect(day.trustedDepthCm).toBe(39);
      expect(day.trustedSpreadCm).toBe(0);
      expect(day.modelDepthsCm).not.toContain(137);
      expect(day.depth).toEqual({ cm: 39, source: 'icon_d2' }); // KNMI never lifts, anywhere
      const series = { id: 'kitzsteinhorn', times, values };
      expect(withoutIgnoredDepths(series, 'grassy')).toBe(series);
      expect(withoutIgnoredDepths(series, 'glacier').values.knmi_harmonie_arome_europe!.snow_depth!.every((x) => x === null)).toBe(true);
      expect(values.knmi_harmonie_arome_europe.snow_depth[0]).toBe(1.37); // the raw series (history) keeps it
    });

    it('asks for KNMI’s snow depth on its own, with the same spots and hours as the main request', () => {
      const main = picksQuery(two, 4);
      expect(picksDepthQuery(two, 4)).toEqual({ ...main, variables: ['snow_depth'], models: ['knmi_harmonie_arome_europe'] });
    });
  });

  it('leaves DMI out of the depth check: it has no snow depth (#104)', () => {
    const s: SpotSeries = {
      id: 'x',
      times: ['2026-12-05T06:00Z'],
      values: { ecmwf_ifs: { snow_depth: [0.2] }, gfs_seamless: { snow_depth: [0.05] }, dmi_harmonie_arome_europe: { snow_depth: [null] } },
    };
    expect(modelDepthsCm(s, 0)).toEqual([20, 5]);
  });

  it('asks for ECMWF at 9 km, DMI (#104) and ICON-EU (#114), not ECMWF at 0.25°', () => {
    expect(PICKS_MODELS).toEqual(['ecmwf_ifs', 'gfs_seamless', 'icon_d2', 'icon_eu', 'dmi_harmonie_arome_europe']);
  });
});

describe('liftedDepth (#55)', () => {
  // Four hours; 08:00 is hour 3. Our snowpack grows 9 → 9.5 cm; ICON-D2 has 26 cm, then its horizon ends.
  const times = ['2026-11-29T04:00Z', '2026-11-29T05:00Z', '2026-11-29T06:00Z', '2026-11-29T07:00Z'];
  const ours = [9, 9.2, 9.4, 9.5];
  const oursAt = (i: number) => ours[i]!;
  const at = (icon: (number | null)[], ecmwf: (number | null)[] = [null, null, null, null]): SpotSeries => ({
    id: 'praded',
    times,
    values: { icon_d2: { snow_depth: icon }, ecmwf_ifs025: { snow_depth: ecmwf } },
  });

  it('takes ICON-D2’s depth where it is deeper than ours, and says so', () => {
    expect(liftedDepth(at([0.25, 0.25, 0.26, 0.26]), 3, oursAt)).toEqual({ cm: 26, source: 'icon_d2' });
  });

  it('keeps ours where ICON-D2 is shallower or has no data', () => {
    expect(liftedDepth(at([0.05, 0.05, 0.05, 0.05]), 3, oursAt)).toEqual({ cm: 9.5, source: null });
    expect(liftedDepth(at([null, null, null, null]), 3, oursAt)).toEqual({ cm: 9.5, source: null });
  });

  it('carries ICON-D2’s last depth forward with our change since, past its horizon', () => {
    // Last ICON-D2 value at hour 1 (25 cm); ours grew 9.2 → 9.5 since: 25.3 cm.
    expect(liftedDepth(at([0.25, 0.25, null, null]), 3, oursAt)).toEqual({ cm: 25.3, source: 'icon_d2' });
  });

  it('only lifts with the models the settings name', () => {
    expect(liftedDepth(at([null, null, null, null], [0.4, 0.4, 0.4, 0.4]), 3, oursAt)).toEqual({ cm: 9.5, source: null });
    const none = { ...DEFAULT_SCORING, depth: { ...DEFAULT_SCORING.depth, liftFrom: {} } };
    expect(liftedDepth(at([0.26, 0.26, 0.26, 0.26]), 3, oursAt, none)).toEqual({ cm: 9.5, source: null });
  });
});

describe('firstScoredDate (#198)', () => {
  it('is today until the daytime window ends at 16:00 local, then tomorrow', () => {
    expect(firstScoredDate('2026-12-08T14:59:00Z')).toBe('2026-12-08');
    expect(firstScoredDate('2026-12-08T15:00:00Z')).toBe('2026-12-09');
  });
  it('follows the clock change in Warsaw, not the machine: 16:00 is 14:00 UTC after 29 Mar 2026', () => {
    expect(firstScoredDate('2026-03-28T14:59:00Z')).toBe('2026-03-28');
    expect(firstScoredDate('2026-03-29T13:59:00Z')).toBe('2026-03-29');
    expect(firstScoredDate('2026-03-29T14:00:00Z')).toBe('2026-03-30');
  });
  it('goes over a month end', () => {
    expect(firstScoredDate('2026-12-31T22:07:00Z')).toBe('2027-01-01');
  });
});

describe('forecastDates from a date (#198)', () => {
  const praded = series.find((s) => s.id === 'praded')!;
  const local = localise(praded.times, DEFAULT_SCORING);
  it('starts at `from` instead of today, and still stops at what the series reaches', () => {
    expect(forecastDates(local, NOW, 3, DEFAULT_SCORING, '2026-11-29')).toEqual(['2026-11-29', '2026-11-30']);
    expect(forecastDates(local, NOW, 1, DEFAULT_SCORING, '2026-11-29')).toEqual(['2026-11-29']);
  });
  it('is today without it', () => {
    expect(forecastDates(local, NOW, 3)).toEqual(['2026-11-28', '2026-11-29', '2026-11-30']);
  });
  it('gives picks no today when told to start tomorrow', () => {
    const report = picks(two, series, { now: NOW, days: 3, top: 3, from: '2026-11-29', problems, coverage });
    expect(Object.keys(report.ranked.lift)).toEqual(['2026-11-29', '2026-11-30']);
  });
});

describe('hoursSinceSnowfall', () => {
  it('counts back from 08:00 to the last snowing hour', () => {
    expect(hoursSinceSnowfall([0, 1, 0.5, 0, 0], 5)).toBe(3);
  });
  it('ignores a trace below the threshold', () => {
    expect(hoursSinceSnowfall([1, 0.05, 0.05], 3)).toBe(3);
  });
  it('is null when it did not snow in the series', () => {
    expect(hoursSinceSnowfall([0, null, 0], 3)).toBeNull();
  });
});

describe('snow water (#46)', () => {
  const times = ['2026-11-29T05:00Z', '2026-11-29T06:00Z', '2026-11-29T07:00Z'];

  it("takes each model's snowfall water equivalent, and its snowfall cm turned back into water where that is missing", () => {
    const s = withSnowWater({
      id: 'x',
      times,
      values: {
        icon_d2: { snowfall: [0.63, 0.7, null], snowfall_water_equivalent: [0.9, null, null] },
        ecmwf_ifs025: { snowfall: [0.35, 0, 1.4] }, // no water equivalent at all
      },
    });
    expect(s.values.icon_d2!.snowfall_water_equivalent).toEqual([0.9, 1, null]);
    expect(s.values.ecmwf_ifs025!.snowfall_water_equivalent).toEqual([0.5, 0, 2]);
  });

  it('says in the data problems where the snow water was worked out from cm (#48 review)', () => {
    const lines = snowWaterFallbacks({
      id: 'x',
      times,
      values: {
        icon_d2: { snowfall: [0.63, 0.7, null], snowfall_water_equivalent: [0.9, null, null] }, // has water: fine
        ecmwf_ifs025: { snowfall: [0.35, 0, 1.4] }, // water never came
        gfs_seamless: { snowfall: [null, null, null] }, // nothing at all: the parser already reports it
      },
    });
    expect(lines).toEqual(['x: snow water from ecmwf_ifs025 worked out from snowfall / 0.7']);
  });

  it('counts a model that sends only snow water in the confidence spread (#48 review)', () => {
    const local = localise(hrs, DEFAULT_SCORING);
    const series: SpotSeries = {
      id: 'x',
      times: hrs,
      values: { ecmwf_ifs025: { snowfall_water_equivalent: flat(0.5) }, gfs_seamless: { snowfall: flat(0) } },
    };
    // 72 h × 0.5 mm against nothing: without the water-only model there would be one model and no spread.
    expect(snowSpreadMm(withSnowWater(series), local, '2026-11-29', DEFAULT_SCORING)).toBe(36);
  });

  // Twelve hours of snow before Sunday. Praděd: 0.7 cm/h at −10 °C (1 mm of water an hour, 60 kg/m³).
  // Szrenica: 1.4 cm/h at −3 °C (2 mm, 120 kg/m³). Reading Open-Meteo's cm as depth gave 8.4 cm of light
  // snow against 16.8 cm of medium, so Szrenica won; as water both get 20 cm, and the lighter snow wins.
  const hrs = Array.from({ length: 6 * 24 }, (_, i) => new Date(Date.UTC(2026, 10, 25, i)).toISOString().replace(':00:00.000Z', ':00Z'));
  const storm = (h: number) => h >= 3 * 24 + 18 && h < 4 * 24 + 6; // 28 Nov 18:00Z – 29 Nov 06:00Z
  const flat = (x: number) => hrs.map(() => x);
  const weather = (cmPerHour: number, tempC: number) => ({
    snowfall: hrs.map((_, h) => (storm(h) ? cmPerHour : 0)),
    snowfall_water_equivalent: hrs.map((_, h) => (storm(h) ? cmPerHour / 0.7 : 0)),
    rain: flat(0),
    temperature_2m: flat(tempC),
    wind_speed_10m: flat(5),
    wind_gusts_10m: flat(10),
    cloud_cover: flat(10),
  });
  const model = (w: ReturnType<typeof weather>) => ({ ecmwf_ifs025: w, gfs_seamless: w, icon_d2: w });
  const synthetic: SpotSeries[] = [
    { id: 'praded', times: hrs, values: model(weather(0.7, -10)) },
    { id: 'szrenica', times: hrs, values: model(weather(1.4, -3)) },
  ];

  it('ranks cold powder above denser snow that Open-Meteo calls twice the cm', () => {
    // Splitboard: Praděd has no lifts, so lift mode would exclude it whatever the snow.
    const ranked = picks(grassyPair, synthetic, { now: NOW, days: 2, top: 3, problems: [] }).ranked.splitboard['2026-11-29']!;
    expect(ranked.map((x) => x.spotId)).toEqual(['praded', 'szrenica']);
    expect(ranked.some((x) => x.excluded)).toBe(false);
  });
});

describe('our rain/snow split at the summit (#122)', () => {
  // Szrenica's top, 1,362 m. Each hour: the model's temperature at the top, its freezing level, its total,
  // and how it split it.
  const times = ['2026-12-03T14:00Z', '2026-11-23T19:00Z', '2026-11-12T20:00Z'];
  const at = (values: SpotSeries['values']) => withOurSplit({ id: 'szrenica', times, elevationM: 1362, values });
  const gfs = {
    // 3 Dec: −1.5 °C at the top, but the freezing level at 2,800 m: real rain on the snow (Wrocław iced over).
    // 23 Nov: −7.8 °C under a 500 m freezing level: the model's 0.6 mm of "rain" is our height shift.
    // 12 Nov: +1 °C at the top under a low freezing level: rain.
    temperature_2m: [-1.5, -7.8, 1],
    freezing_level_height: [2800, 500, 900],
    precipitation: [0.3, 1.6, 1.5],
    rain: [0.3, 0.6, 1.5],
    snowfall_water_equivalent: [0, 1, 0],
  };

  it('keeps rain under warm air aloft, and turns cold rain under a low freezing level into snow', () => {
    const v = at({ gfs_seamless: gfs }).values.gfs_seamless!;
    expect(v.rain).toEqual([0.3, 0, 1.5]);
    expect(v.snowfall_water_equivalent).toEqual([0, 1.6, 0]);
  });

  it('never counts water twice: snow water + rain is the model’s precipitation, every hour', () => {
    const v = at({ gfs_seamless: gfs }).values.gfs_seamless!;
    times.forEach((_, i) => expect(v.rain![i]! + v.snowfall_water_equivalent![i]!).toBeCloseTo(gfs.precipitation[i]!));
  });

  it('gives ECMWF, which has no freezing level, the other models’ median', () => {
    const ecmwf = { temperature_2m: [-1.5, -7.8, -3], freezing_level_height: [null, null, null], precipitation: [0.3, 1.6, 1], rain: [0.3, 0.6, 1], snowfall_water_equivalent: [0, 1, 0] };
    const level = (fl: number[]) => ({ ...gfs, freezing_level_height: fl });
    // Hour 3: 400, 900 and 3,000 m: the median, 900 m, is under the top, so −3 °C there is snow.
    const v = at({ ecmwf_ifs: ecmwf, gfs_seamless: level([2800, 500, 400]), icon_d2: level([2800, 500, 900]), icon_eu: level([2800, 500, 3000]) }).values.ecmwf_ifs!;
    expect(v.rain).toEqual([0.3, 0, 0]);
    expect(v.snowfall_water_equivalent).toEqual([0, 1.6, 1]);
  });

  it('only drops the cold rain of a model in `dropColdRain` (DMI), keeping its own snow', () => {
    const v = at({ dmi_harmonie_arome_europe: gfs }).values.dmi_harmonie_arome_europe!;
    expect(v.rain).toEqual([0.3, 0, 1.5]);
    expect(v.snowfall_water_equivalent).toEqual([0, 1, 0]);
  });

  it('splits rain + snow water when precipitation is missing, and keeps the model’s split without a freezing level or a height', () => {
    const { precipitation: _p, ...noTotal } = gfs;
    expect(at({ gfs_seamless: noTotal }).values.gfs_seamless!.snowfall_water_equivalent).toEqual([0, 1.6, 0]);
    const noLevel = { ...gfs, freezing_level_height: [null, null, null] };
    expect(at({ gfs_seamless: noLevel }).values.gfs_seamless!.rain).toEqual(gfs.rain);
    expect(withOurSplit({ id: 'szrenica', times, values: { gfs_seamless: gfs } }).values.gfs_seamless!.rain).toEqual(gfs.rain);
  });

  it('moves the cut-off up by `freezingLevelMarginM`: snow can survive below the 0 °C level', () => {
    const near = { ...gfs, freezing_level_height: [1600, 1600, 1600] }; // 238 m over the summit
    const split = (marginM: number) =>
      withOurSplit({ id: 'szrenica', times, elevationM: 1362, values: { gfs_seamless: near } }, { ...DEFAULT_SCORING, split: { ...DEFAULT_SCORING.split, freezingLevelMarginM: marginM } }).values.gfs_seamless!;
    expect(split(0).snowfall_water_equivalent).toEqual([0, 0, 0]);
    expect(split(300).snowfall_water_equivalent).toEqual([0.3, 1.6, 0]); // the +1 °C hour stays rain
  });

  it('leaves a depth-only model (KNMI) as it is', () => {
    const knmi = { snow_depth: [0.3, 0.3, 0.3] };
    expect(at({ gfs_seamless: gfs, knmi_harmonie_arome_europe: knmi }).values.knmi_harmonie_arome_europe).toBe(knmi);
  });

  it('carries the summit height from the request into each series', () => {
    expect(series.map((s) => s.elevationM)).toEqual(two.map((s) => s.topElevationM));
  });
});

describe('picks with our rain/snow split, on made-up weather (#122)', () => {
  // Both spots: a base from 25 Nov, then a night storm at −7 °C under a 500 m freezing level into Sunday.
  // At Praděd the models call the storm "rain" (their cell's split); at Szrenica they call it snow, but at
  // 06:00Z drizzle falls at −1.5 °C under warm air aloft (freezing level 2,800 m): rain on the snow.
  const hrs = Array.from({ length: 6 * 24 }, (_, i) => new Date(Date.UTC(2026, 10, 25, i)).toISOString().replace(':00:00.000Z', ':00Z'));
  const base = (h: number) => h < 24;
  const storm = (h: number) => h >= 3 * 24 + 18 && h < 4 * 24 + 6; // 28 Nov 18:00Z – 29 Nov 06:00Z
  const drizzle = (h: number) => h === 4 * 24 + 6; // 29 Nov 06:00Z, before Sunday 08:00 local
  const weather = (stormAsRain: boolean, withDrizzle: boolean, stormMm = 1.2) => {
    const wet = (h: number) => withDrizzle && drizzle(h);
    const precipitation = hrs.map((_, h) => (base(h) ? 1 : storm(h) ? stormMm : wet(h) ? 0.3 : 0));
    const rain = hrs.map((_, h) => (storm(h) && stormAsRain ? stormMm : wet(h) ? 0.3 : 0));
    return {
      precipitation,
      rain,
      snowfall_water_equivalent: precipitation.map((p, h) => p - rain[h]!),
      temperature_2m: hrs.map((_, h) => (wet(h) ? -1.5 : -7)),
      freezing_level_height: hrs.map((_, h) => (wet(h) ? 2800 : 500)),
      wind_speed_10m: hrs.map(() => 5),
      wind_gusts_10m: hrs.map(() => 10),
      cloud_cover: hrs.map(() => 100),
    };
  };
  const at = (id: string, w: ReturnType<typeof weather>): SpotSeries => ({
    id,
    times: hrs,
    elevationM: grassyPair.find((s) => s.id === id)!.topElevationM,
    values: { ecmwf_ifs: w, gfs_seamless: w },
  });
  const synthetic = [at('praded', weather(true, false)), at('szrenica', weather(false, true))];
  const sunday = (id: string) => spotDays(grassyPair.find((s) => s.id === id)!, synthetic.find((s) => s.id === id)!, ['2026-11-29'])[0]!.snowpack;

  it('reads the cold "rain" under a low freezing level as powder, and the drizzle under warm air aloft as rain on the snow', () => {
    expect(sunday('praded').surface).toBe('powder');
    expect(sunday('praded').flags.rainOnSnow).toBe(false);
    expect(sunday('szrenica').flags.rainOnSnow).toBe(true);
    expect(sunday('szrenica').surface).not.toBe('powder');
  });

  it('ranks Praděd’s cold "rain" storm, now snow, above a smaller real snowfall; with the models’ split it lost', () => {
    // Szrenica gets half the storm, as snow, and no drizzle.
    const series = [at('praded', weather(true, false)), at('szrenica', weather(false, false, 0.6))];
    const sunday = (xs: SpotSeries[]) => picks(grassyPair, xs, { now: NOW, days: 2, top: 3, problems: [] }).ranked.splitboard['2026-11-29']!;
    const after = sunday(series);
    expect(after.map((x) => x.spotId)).toEqual(['praded', 'szrenica']);
    expect(after[0]!.score).toBeGreaterThan(after[1]!.score);
    // Without a height the models' own split stays: Praděd's storm is rain on the snow, as before #122.
    const before = sunday(series.map(({ elevationM: _height, ...s }) => s));
    expect(before.map((x) => x.spotId)).toEqual(['szrenica', 'praded']);
  });
});

describe('picks with DMI where ICON-D2 is missing, on made-up weather (#104)', () => {
  // The same overnight storm into Sunday at both spots, under full cloud; only the snow water differs.
  // ICON-D2 has nothing (as in the Beskids and Tatras), so DMI is the only high-resolution model.
  // 12 hours of snow water, below where more new snow stops adding score. Praděd: the global models
  // 0.4 mm/h, DMI 2.0. Szrenica: the global models 1.4, DMI 0.6. Equal weights: Praděd 11.2 mm,
  // Szrenica 13.6. DMI at 2×: Praděd 14.4 mm, Szrenica 12.0.
  const hrs = Array.from({ length: 6 * 24 }, (_, i) => new Date(Date.UTC(2026, 10, 25, i)).toISOString().replace(':00:00.000Z', ':00Z'));
  const storm = (h: number) => h >= 3 * 24 + 18 && h < 4 * 24 + 6; // 28 Nov 18:00Z – 29 Nov 06:00Z
  const flat = (x: number | null) => hrs.map(() => x);
  const model = (mmPerHour: number) => ({
    snowfall_water_equivalent: hrs.map((_, h) => (storm(h) ? mmPerHour : 0)),
    rain: flat(0),
    temperature_2m: flat(-8),
    wind_speed_10m: flat(5),
    wind_gusts_10m: flat(10),
    cloud_cover: flat(100),
  });
  const values = (global: number, dmi: number) => ({
    ecmwf_ifs: model(global),
    gfs_seamless: model(global),
    icon_d2: { snowfall_water_equivalent: flat(null), rain: flat(null) },
    dmi_harmonie_arome_europe: model(dmi),
  });
  const synthetic: SpotSeries[] = [
    { id: 'praded', times: hrs, values: values(0.4, 2.0) },
    { id: 'szrenica', times: hrs, values: values(1.4, 0.6) },
  ];
  const sunday = (s: typeof DEFAULT_SCORING) => picks(grassyPair, synthetic, { now: NOW, days: 2, top: 3, problems: [] }, s).ranked.splitboard['2026-11-29']!;

  it('with every model equal, Szrenica leads: more snow from the global models', () => {
    expect(sunday({ ...DEFAULT_SCORING, modelWeights: {} }).map((x) => x.spotId)).toEqual(['szrenica', 'praded']);
  });

  it('with DMI at 2×, as by default, Praděd leads: the high-resolution model sees more snow there', () => {
    const ranked = sunday(DEFAULT_SCORING);
    expect(ranked.map((x) => x.spotId)).toEqual(['praded', 'szrenica']);
    expect(ranked[0]!.score).toBeGreaterThan(ranked[1]!.score);
  });
});

describe('picks with slope exposure on made-up weather (#68)', () => {
  // The same weather at both spots: a cold night of snow into Sunday, then a clear Sunday at −2 °C.
  // Facing south, Sunday's sun crusts the new snow; facing north it stays powder for Monday.
  const hrs = Array.from({ length: 6 * 24 }, (_, i) => new Date(Date.UTC(2026, 10, 25, i)).toISOString().replace(':00:00.000Z', ':00Z'));
  const storm = (h: number) => h >= 3 * 24 + 18 && h < 4 * 24 + 6; // 28 Nov 18:00Z – 29 Nov 06:00Z
  const w = {
    snowfall: hrs.map((_, h) => (storm(h) ? 1 : 0)),
    snowfall_water_equivalent: hrs.map((_, h) => (storm(h) ? 1.2 : 0)),
    rain: hrs.map(() => 0),
    temperature_2m: hrs.map((_, h) => (storm(h) ? -8 : -2)),
    wind_speed_10m: hrs.map(() => 5),
    wind_gusts_10m: hrs.map(() => 10),
    cloud_cover: hrs.map((_, h) => (storm(h) ? 100 : 0)),
  };
  const values = { ecmwf_ifs025: w, gfs_seamless: w, icon_d2: w };
  const synthetic: SpotSeries[] = [
    { id: 'praded', times: hrs, values },
    { id: 'szrenica', times: hrs, values },
  ];
  const facing = (praded: Spot['exposure'], szrenica: Spot['exposure']) =>
    grassyPair.map((s) => ({ ...s, exposure: s.id === 'praded' ? praded : szrenica }));
  const monday = (sp: Spot[]) => picks(sp, synthetic, { now: NOW, days: 3, top: 3, problems: [] }).ranked.splitboard['2026-11-30']!;

  it('on flat slopes the two score the same', () => {
    const [a, b] = monday(facing(['flat'], ['flat']));
    expect(a!.score).toBe(b!.score);
  });

  it('north-facing Szrenica moves above south-facing Praděd, and the reasons say why', () => {
    const ranked = monday(facing(['S'], ['N']));
    expect(ranked.map((x) => x.spotId)).toEqual(['szrenica', 'praded']);
    expect(ranked[0]!.score).toBeGreaterThan(ranked[1]!.score);
    // Flat slopes keep their powder at −2 °C too, so the north side has nothing different to say.
    expect(ranked[0]!.reasons.some((r) => r.includes(' side'))).toBe(false);
    // Right after the safety notes, before the snow numbers.
    expect(ranked[1]!.reasons[ranked[1]!.notes]).toBe('south side: sun crust (flat slopes: powder)');
    expect(ranked[1]!.reasons).toContain('surface: crust');
  });

  it('a spot with both sides is scored once, on its better side, and says which', () => {
    const ranked = monday(facing(['S', 'N'], ['flat']));
    expect(ranked.filter((x) => x.spotId === 'praded')).toHaveLength(1);
    const praded = ranked.find((x) => x.spotId === 'praded')!;
    expect(praded.reasons[praded.notes]).toBe('north side');
    // The south side's crust doesn't pull it down: the score is the north side's alone.
    const northOnly = monday(facing(['N'], ['flat'])).find((x) => x.spotId === 'praded')!;
    expect(praded.score).toBe(northOnly.score);
    expect(praded.reasons).not.toContain('surface: crust');
  });
});

describe('picks and the report', () => {
  const report = picks(two, series, { now: NOW, days: 3, top: 3, problems, coverage });
  const text = formatPicks(report);

  it('on the recorded response, tells ICON-D2’s known gaps once under MODEL COVERAGE, not as problems (#98)', () => {
    // Kasprowy Wierch is outside ICON-D2's area: once, as coverage, none of its 8 "missing" lines.
    expect(coverage).toContainEqual({ spotId: 'kasprowy-wierch', model: 'icon_d2', kind: 'area' });
    expect(problems.filter((p) => p.startsWith('kasprowy-wierch: ') && p.includes('icon_d2'))).toEqual([]);
    expect(text).toMatch(/MODEL COVERAGE\n {2}ICON-D2 doesn't cover Kasprowy Wierch \(outside its area\)/);
    // Recorded on 2026-11-28, before snow water and snow depth were asked for: at Praděd ICON-D2 has
    // some variables and not others, which stays a real problem.
    expect(problems).toContain('praded: snow_depth from icon_d2 is missing');
  });

  it('ranks every mode for every date', () => {
    expect(Object.keys(report.ranked.lift)).toEqual(['2026-11-28', '2026-11-29', '2026-11-30']);
    expect(report.ranked.dog['2026-11-28']).toHaveLength(2);
  });

  it('prints the source, the avalanche warning, and each mode', () => {
    expect(text).toMatch(/Open-Meteo/);
    expect(text).toMatch(/Avalanche levels are not read yet/);
    // Each mode's one name (#268), in capitals, as a heading line of its own.
    for (const title of ['LIFT', 'SPLIT', 'DOG', 'PISTE']) expect(text).toContain(`\n\n${title}\n`);
  });

  it('puts the avalanche note first on every pick line', () => {
    const lines = text.split('\n').filter((l) => /^\s+\d\. /.test(l));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l).toMatch(/\s(avalanche|no avalanche bulletin)/);
  });

  it('always prints why confidence is lower, past the reasons cut-off (#40)', () => {
    const score: Score = {
      spotId: 'praded',
      date: '2026-11-29',
      mode: 'dog',
      score: 65,
      excluded: false,
      scoreIfAllowed: null,
      failedRules: 0,
      facts: 0,
      notes: 1,
      confidence: 'medium',
      confidenceWhy: 'snow on the ground uncertain: models say 4–26 cm, ours 9.5 cm',
      avalancheLevel: 'unknown',
      reasons: ['avalanche level not available: check the bulletin before going', 'a', 'b', 'c', 'd', 'e'],
    };
    const out = formatPicks({ generatedAt: NOW, spotNames: { praded: 'Praděd' }, ranked: { lift: {}, splitboard: {}, dog: { '2026-11-29': [score] }, piste: {} }, problems: [], coverage: [], top: 3, homeBase: false });
    const line = out.split('\n').find((l) => l.includes('Praděd'))!;
    expect(line).toMatch(/· c · snow on the ground uncertain: models say 4–26 cm, ours 9\.5 cm$/);
    expect(line).not.toContain(' d ');
  });

  describe('closest misses fill a short list (#54)', () => {
    const avalanche = 'avalanche level not available: check the bulletin before going';
    const score = (spotId: string, over: Partial<Score>): Score => ({
      spotId,
      date: '2026-11-29',
      mode: 'dog',
      score: 0,
      excluded: true,
      scoreIfAllowed: null,
      failedRules: 1,
      facts: 0,
      notes: 1,
      confidence: 'medium',
      confidenceWhy: null,
      avalancheLevel: 'unknown',
      reasons: [avalanche],
      ...over,
    });
    const why = 'snow on the ground uncertain: models say 4–26 cm, ours 9.5 cm';
    const scores = [
      score('ramzova', { score: 64, excluded: false, failedRules: 0, reasons: [avalanche, '95% sun'] }),
      score('czarna-gora', { scoreIfAllowed: 59, reasons: ['8.9 cm of snow: too thin to ride on grassy ground', avalanche] }),
      score('praded', { scoreIfAllowed: 65, confidenceWhy: why, reasons: ['9.5 cm of snow: too thin to ride on grassy ground', avalanche] }),
      score('snieznik', { scoreIfAllowed: 40, reasons: ['60% cloud: not sunny enough', avalanche] }),
      score('kasprowy-wierch', { scoreIfAllowed: null, facts: 1, reasons: ['dogs are not allowed here', avalanche] }),
      // Fails three rules: a high score without them, but further from going than a one-rule miss (#56 review).
      score('jasna-chopok', {
        scoreIfAllowed: 76,
        failedRules: 3,
        reasons: ['-16 °C: too cold for the dog', 'wind 45 km/h: too windy for the dog', '80% cloud: not sunny enough', avalanche],
      }),
    ];
    const names = { ramzova: 'Ramzová', 'czarna-gora': 'Czarna Góra', praded: 'Praděd', snieznik: 'Śnieżnik', 'kasprowy-wierch': 'Kasprowy', 'jasna-chopok': 'Jasná' };
    const text = formatPicks({ generatedAt: NOW, spotNames: names, ranked: { lift: {}, splitboard: {}, dog: { '2026-11-29': scores }, piste: {} }, problems: [], coverage: [], top: 3, homeBase: false });
    const lines = text.split('\n').filter((l) => /^\s+(\d\.|–) /.test(l));

    it('puts the real pick first, then the closest misses by their score without the rule', () => {
      expect(lines.map((l) => [l.trim()[0], Object.values(names).find((n) => l.includes(n))])).toEqual([
        ['1', 'Ramzová'],
        ['–', 'Praděd'],
        ['–', 'Czarna Góra'],
      ]);
    });

    it('marks a miss as out, reason first, keeps the avalanche note and why confidence is lower, score in brackets', () => {
      expect(lines[1]).toContain('(65)');
      expect(lines[1]).toMatch(/out: 9\.5 cm of snow: too thin to ride on grassy ground · avalanche level not available/);
      expect(lines[1]).toMatch(/· snow on the ground uncertain: models say 4–26 cm, ours 9\.5 cm$/);
    });

    it('ranks misses on fewer rules first, and names every rule a miss failed (#56 review)', () => {
      expect(nearMisses(scores, 5).map((s) => s.spotId)).toEqual(['praded', 'czarna-gora', 'snieznik', 'jasna-chopok']);
      const all = formatPicks({ generatedAt: NOW, spotNames: names, ranked: { lift: {}, splitboard: {}, dog: { '2026-11-29': [scores[5]!] }, piste: {} }, problems: [], coverage: [], top: 1, homeBase: false });
      expect(all).toMatch(/\(76\).*out: -16 °C: too cold for the dog; wind 45 km\/h: too windy for the dog; 80% cloud: not sunny enough · avalanche/);
    });

    it('never fills the list with a spot out for a fact', () => {
      expect(nearMisses(scores, 6).map((s) => s.spotId)).not.toContain('kasprowy-wierch');
      expect(text).not.toContain('Kasprowy');
    });

    it('adds nothing when the list is already full', () => {
      expect(nearMisses(scores, 0)).toEqual([]);
    });
  });

  describe('nearby spots when the top picks are far (#248)', () => {
    const avalanche = 'avalanche level not available: check the bulletin before going';
    const score = (spotId: string, value: number, over: Partial<Score> = {}): Score => ({
      spotId,
      date: '2026-11-29',
      mode: 'lift',
      score: value,
      excluded: false,
      scoreIfAllowed: null,
      failedRules: 0,
      facts: 0,
      notes: 1,
      confidence: 'high',
      confidenceWhy: null,
      avalancheLevel: 'unknown',
      reasons: [avalanche, 'deep fresh snow'],
      ...over,
    });
    // Made-up spots, ranked best first, and a made-up drive table: the glaciers far, the rest a day trip or just over.
    const scores = [
      score('glacier-a', 90),
      score('glacier-b', 88),
      score('glacier-c', 86),
      score('just-over', 80),
      score('closed', 0, { excluded: true, scoreIfAllowed: 79, failedRules: 1, reasons: ['gusts 60 km/h: lifts may close', avalanche] }),
      score('edge', 70),
      score('unknown-drive', 66),
      score('close', 62, { confidence: 'low' }),
      score('close-b', 61),
      score('close-c', 59),
    ];
    const drive = { 'glacier-a': 12, 'glacier-b': 12.5, 'glacier-c': 13, 'just-over': 5.5, closed: 1, edge: 5, close: 1, 'close-b': 1.5, 'close-c': 2 };
    const top = scores.slice(0, 3);
    const names = { 'glacier-a': 'Glacier A', 'glacier-b': 'Glacier B', 'glacier-c': 'Glacier C', edge: 'Edge Hill', close: 'Close Hill', 'close-b': 'Close Ridge' };

    it('takes the best spots within the limit, inclusive, never a top pick, one out, or one without a drive', () => {
      expect(nearbyPicks(scores, top, drive, 5, 3).map((s) => s.spotId)).toEqual(['edge', 'close', 'close-b']);
      expect(nearbyPicks(scores, top, drive, 5, 1).map((s) => s.spotId)).toEqual(['edge']);
    });

    it('finds none without a drive table, or when every top pick is within the limit', () => {
      expect(nearbyPicks(scores, top, undefined, 5, 3)).toEqual([]);
      expect(nearbyPicks(scores, top, null, 5, 3)).toEqual([]);
      const near = [scores[5]!, scores[7]!, scores[8]!];
      expect(nearbyPicks(scores, near, drive, 5, 3)).toEqual([]);
    });

    const report = { generatedAt: NOW, spotNames: names, ranked: { lift: { '2026-11-29': scores }, splitboard: {}, dog: {}, piste: {} }, problems: [], coverage: [], top: 3, homeBase: true };

    it('prints one Nearby line under the day, after the near misses, each score with how sure it is; none without a home base', () => {
      const lines = formatPicks({ ...report, nearby: { driveHours: drive, maxDriveHours: 5 } }).split('\n');
      const at = lines.indexOf('    Nearby:  Edge Hill 70 (high) · Close Hill 62 (low) · Close Ridge 61 (high)');
      expect(at).toBeGreaterThan(lines.findIndex((l) => l.includes('Glacier C')));
      expect(formatPicks({ ...report, homeBase: false })).not.toContain('Nearby');
    });

    it('uses the limit the report carries, not the default (#249 review)', () => {
      const line = formatPicks({ ...report, nearby: { driveHours: drive, maxDriveHours: 1 } }).split('\n').find((l) => l.startsWith('    Nearby:'));
      expect(line).toBe('    Nearby:  Close Hill 62 (low)');
    });
  });

  it('carries the drive table it personalised with and the nearby limit, only with a home base (#248)', () => {
    const home = { lat: 49, lon: 18 }; // made up, as in config/home.example.json
    const tuned = withOverrides({ nearby: { maxDriveHours: 2 } });
    const withHome = picks(two, series, { now: NOW, days: 1, top: 3, problems: [], home }, tuned);
    expect(Object.keys(withHome.nearby!.driveHours).sort()).toEqual(['kasprowy-wierch', 'praded']);
    expect(withHome.nearby!.maxDriveHours).toBe(2);
    expect(report.nearby).toBeUndefined();
  });

  it('applies the drive limit from a home base as the personal step, and says in the header whether there is one (#43, #61)', () => {
    const home = { lat: 49, lon: 18 }; // made up, as in config/home.example.json
    const withHome = picks(two, series, { now: NOW, days: 1, top: 3, problems: [], home });
    const dog = (r: typeof report) => r.ranked.dog['2026-11-28']!;
    expect(withHome.homeBase).toBe(true);
    // Praděd is about 2.5 h from the made-up home: in; Kasprowy about 0.5 h: dogs banned there anyway.
    expect(dog(withHome).find((x) => x.spotId === 'praded')!.reasons.join(' ')).not.toMatch(/too far/);
    expect(formatPicks(withHome)).toContain('Drive times are estimates from your home base');
    expect(formatPicks(report)).toContain('No home base set: the drive doesn’t count (split, dog and piste days).');
    // A home far away puts both out for the dog, while the shared run (no home) is unchanged.
    const far = picks(two, series, { now: NOW, days: 1, top: 3, problems: [], home: { lat: 45, lon: 5 } });
    expect(dog(far).every((x) => x.excluded)).toBe(true);
    expect(dog(far).find((x) => x.spotId === 'praded')!.reasons.join(' ')).toMatch(/h drive: too far for a dog day/);
    expect(dog(picks(two, series, { now: NOW, days: 1, top: 3, problems: [] }))).toEqual(dog(report));
  });

  it('scores with the levels read from the bulletins (#185): the dog’s limit applies, a day not read stays unknown', () => {
    const day = picks(two, series, { now: NOW, days: 1, top: 3, problems: [] }).ranked.dog;
    const date = Object.keys(day)[0]!;
    const reading = (level: 1 | 2 | 3 | 4 | 5) => ({ [date]: { level, from: `${date}T00:00:00Z`, until: `${date}T23:00:00Z` } });
    const avalanche = { praded: reading(3), 'kasprowy-wierch': reading(1) };
    const scored = picks(two, series, { now: NOW, days: 1, top: 3, problems: [], avalanche }).ranked.dog[date]!;
    const praded = scored.find((s) => s.spotId === 'praded')!;
    expect(praded.avalancheLevel).toBe(3);
    expect(praded.excluded).toBe(true); // above the dog's limit
    expect(praded.reasons.some((r) => /too high for the dog/.test(r))).toBe(true);
    expect(scored.find((s) => s.spotId === 'kasprowy-wierch')!.avalancheLevel).toBe(1);
    // Without a reading for the day: 'unknown', as before.
    expect(day[date]!.find((s) => s.spotId === 'praded')!.avalancheLevel).toBe('unknown');
  });

  it('takes a later day without a reading as not out yet, today’s as missing, only when bulletins were read (#206)', () => {
    // NOW is 12:00 local on the 28th: today, tomorrow and day 3.
    const [today, tomorrow, day3] = ['2026-11-28', '2026-11-29', '2026-11-30'];
    // Every split day here is out on thin snow, so the penalty shows in the score it would have had.
    const regionless = { ...two.find((s) => s.id === 'kasprowy-wierch')!, avalanche: null };
    const read = { [today]: { level: 2 as const, from: `${today}T00:00:00Z`, until: `${today}T23:00:00Z` } };
    const split = (list: Spot[], avalanche?: Record<string, typeof read>) => picks(list, series, { now: NOW, days: 3, top: 3, problems: [], ...(avalanche && { avalanche }) }).ranked.splitboard;
    const at = (r: ReturnType<typeof split>, date: string, id: string) => r[date]!.find((s) => s.spotId === id)!;
    const notOut = 'avalanche level not out yet: check the bulletin before going';
    const missing = 'avalanche level not available: check the bulletin before going';

    // No bulletins read (`npm run picks`): every region-day missing, with the penalty, as before.
    const cli = split(two);
    for (const date of [today, tomorrow, day3]) expect(at(cli, date, 'praded').reasons).toContain(missing);
    // Praděd read for today only; Kasprowy's region read, none for it on any day (its feed down).
    const read1 = split(two, { praded: read });
    expect(at(read1, today, 'praded').avalancheLevel).toBe(2);
    const notOutYet = [
      ['praded', tomorrow],
      ['praded', day3],
      ['kasprowy-wierch', day3],
    ] as const;
    for (const [id, date] of notOutYet) {
      const s = at(read1, date, id);
      expect(s.avalancheLevel).toBe('unknown');
      expect(s.reasons).toContain(notOut);
      expect(s.scoreIfAllowed! - at(cli, date, id).scoreIfAllowed!).toBe(10); // no "bulletin not loaded" penalty
    }
    // Today without a reading, and tomorrow without today's (a failed fetch reads the same, #206 review):
    // missing, with the penalty.
    for (const date of [today, tomorrow]) {
      expect(at(read1, date, 'kasprowy-wierch').reasons).toContain(missing);
      expect(at(read1, date, 'kasprowy-wierch').scoreIfAllowed).toBe(at(cli, date, 'kasprowy-wierch').scoreIfAllowed);
    }
    // A spot without a region: "no bulletin", whether or not bulletins were read.
    const none = split([two.find((s) => s.id === 'praded')!, regionless], { praded: read });
    expect(at(none, day3, 'kasprowy-wierch')).toEqual(at(split([regionless]), day3, 'kasprowy-wierch'));
    expect(at(none, day3, 'kasprowy-wierch').reasons).toContain('no avalanche bulletin here: judge the snowpack yourself');
  });

  it('takes a day whose bulletin is out with no level as no level, not as missing (#222)', () => {
    // GOPR Karkonosze's bulletin of 6 Dec 2026 for PL-01: out, "no rating" (too little snow to rate yet).
    const szrenica = spots.find((s) => s.id === 'szrenica')!;
    const reading = readingFor(szrenica, parseBulletins(pl), '2026-12-06')!;
    expect(reading.level).toBe('unknown');
    // Szrenica on the recorded days, with Praděd's weather; its bulletin read for today only.
    const [today, tomorrow] = ['2026-11-28', '2026-11-29'];
    const weather = [{ ...series.find((s) => s.id === 'praded')!, id: 'szrenica' }];
    const split = (spot: Spot, avalanche?: AvalancheTable, mode: 'splitboard' | 'dog' = 'splitboard') =>
      picks([spot], weather, { now: NOW, days: 2, top: 3, problems: [], ...(avalanche && { avalanche }) }).ranked[mode];
    const at = (r: ReturnType<typeof split>, date: string) => r[date]!.find((s) => s.spotId === 'szrenica')!;
    const points = (s: Score) => s.scoreIfAllowed ?? s.score;
    const read = split(szrenica, { szrenica: { [today]: reading } });
    const cli = split(szrenica);
    const regionless = split({ ...szrenica, avalanche: null });

    const out = at(read, today);
    expect(out.avalancheLevel).toBe('unknown');
    expect(out.reasons[out.failedRules]).toBe('avalanche bulletin out, no level yet: read its text before going');
    expect(out.reasons.some(isNotOutYetNote)).toBe(false);
    expect(out.reasons.join(' | ')).not.toMatch(/bulletin not loaded/);
    // No penalty: as a spot with no bulletin region, 10 above the same day whose bulletin didn't load.
    expect(points(out)).toBe(points(at(regionless, today)));
    expect(points(out) - points(at(cli, today))).toBe(10);
    // Not set without a reading: tomorrow isn't out yet, and never both.
    expect(at(read, tomorrow).reasons.some(isNotOutYetNote)).toBe(true);
    expect(at(read, tomorrow).reasons.some(isNoLevelNote)).toBe(false);
    // Nor when no bulletins were read: missing, with the penalty (above).
    expect(at(cli, today).reasons.some(isNoLevelNote)).toBe(false);
    expect(at(cli, today).reasons).toContain('avalanche level not available: check the bulletin before going');

    // Partly rated (considerable above 1000 m, not rated below): 'unknown' too (#188), but a level was given,
    // so not available, with the penalty, 10 below the no-level day (#222 review).
    const partlyRated = parseBulletins({
      bulletins: [
        {
          regions: [{ regionID: 'PL-01' }],
          validTime: { startTime: '2026-12-06T00:00:00Z', endTime: '2026-12-07T00:00:00Z' },
          dangerRatings: [{ mainValue: 'considerable', elevation: { lowerBound: '1000' } }, { mainValue: 'no_rating', elevation: { upperBound: '1000' } }],
        },
      ],
    });
    const partly = readingFor(szrenica, partlyRated, '2026-12-06')!;
    expect(partly.level).toBe('unknown');
    const unsure = at(split(szrenica, { szrenica: { [today]: partly } }), today);
    expect(unsure.reasons[unsure.failedRules]).toBe('avalanche level not available: check the bulletin before going');
    expect(unsure.reasons.some(isNoLevelNote)).toBe(false);
    expect(points(out) - points(unsure)).toBe(10);
    // The dog's the same: the no-level day 10 above the partly rated one.
    const dog = (r: AvalancheReading) => points(at(split(szrenica, { szrenica: { [today]: r } }, 'dog'), today));
    expect(dog(reading) - dog(partly)).toBe(10);
  });

  it('reports a spot without data instead of skipping it silently', () => {
    const r = picks([...two, spots.find((s) => s.id === 'pilsko')!], series, { now: NOW, days: 1, top: 3, problems: [] });
    expect(r.problems).toContain('pilsko: no forecast data');
  });
});

describe('model weights in the ranking (#39)', () => {
  // Two spots, the same cold calm weather. At Praděd only ICON-D2 sees the overnight dump (30 cm in
  // Open-Meteo's terms, the global models nothing), as in the Sudetes on 28–29 Nov 2026; at Szrenica
  // every model says 12 cm. Amounts below are Open-Meteo cm; the snowpack turns them into water (#46).
  const times = Array.from({ length: 6 * 24 }, (_, i) => new Date(Date.UTC(2026, 10, 25, i)).toISOString().replace(':00:00.000Z', ':00Z'));
  const night = (h: number) => h >= 3 * 24 + 14 && h < 4 * 24 + 6; // 28 Nov 14:00Z – 29 Nov 06:00Z, 16 hours
  const flat = (x: number) => times.map(() => x);
  const weather = (snowPerHour: number) => ({
    snowfall: times.map((_, h) => (night(h) ? snowPerHour : 0)),
    rain: flat(0),
    temperature_2m: flat(-8),
    wind_speed_10m: flat(5),
    wind_gusts_10m: flat(10),
    cloud_cover: flat(10),
  });
  const synthetic: SpotSeries[] = [
    { id: 'praded', times, values: { ecmwf_ifs025: weather(0), gfs_seamless: weather(0), icon_d2: weather(30 / 16) } },
    { id: 'szrenica', times, values: { ecmwf_ifs025: weather(12 / 16), gfs_seamless: weather(12 / 16), icon_d2: weather(12 / 16) } },
  ];
  // Splitboard, not lift: Praděd has no lifts, so lift mode would exclude it whatever the snow.
  const sunday = (s: ScoringSettings) =>
    picks(grassyPair, synthetic, { now: NOW, days: 2, top: 3, problems: [] }, s).ranked.splitboard['2026-11-29']!;

  it('with equal weights, the 12 cm everyone agrees on beats 10 cm averaged', () => {
    const ranked = sunday({ ...DEFAULT_SCORING, modelWeights: {} });
    expect(ranked.map((x) => x.spotId)).toEqual(['szrenica', 'praded']);
    expect(ranked.some((x) => x.excluded)).toBe(false);
  });

  it('with ICON-D2 at the default 2×, the dump it sees (15 cm blended) comes first', () => {
    const ranked = sunday(DEFAULT_SCORING);
    expect(ranked.map((x) => x.spotId)).toEqual(['praded', 'szrenica']);
    expect(ranked.some((x) => x.excluded)).toBe(false);
  });
});

describe('summaries', () => {
  it('folds the same problem at many spots into one line', () => {
    const lines = summariseProblems([
      'a: snowfall from icon_d2 has 45 of 1512 hours missing',
      'b: snowfall from icon_d2 has 45 of 1512 hours missing',
      'c: rain from gfs_seamless is empty',
    ]);
    expect(lines).toEqual(['snowfall from icon_d2 has 45 of 1512 hours missing (2 spots, e.g. a)', 'c: rain from gfs_seamless is empty']);
  });

  it('never drops the avalanche danger from the reason', () => {
    const why = whyNothing(['avalanche danger 4: not a touring day', 'avalanche danger 4: not a touring day']);
    expect(why).toEqual(['avalanche danger 4: not a touring day (2 spots)']);
    expect(whyNothing(['avalanche danger 3: too high for the dog'])[0]).toMatch(/avalanche danger 3/);
  });

  it('says why nothing was picked, most common reason first', () => {
    expect(whyNothing(['82% cloud: not sunny enough', '64% cloud: not sunny enough', 'dogs are not allowed here'])).toEqual([
      'not sunny enough (2 spots)',
      'dogs are not allowed here (1 spot)',
    ]);
  });

  it('drops the measurement when the reason has times in it, never one spot’s numbers for all (#90)', () => {
    const why = whyNothing(['35% cloud even at its best, 12:00–16:00: not sunny enough', '71% cloud even at its best, 08:00–12:00: not sunny enough']);
    expect(why).toEqual(['not sunny enough (2 spots)']);
  });

  it('groups the sun-share wording the same way (#264)', () => {
    const why = whyNothing(['45% sun even at its best, 10:00–14:00: not sunny enough', '12% sun even at its best, 08:00–12:00: not sunny enough', 'dogs are not allowed here']);
    expect(why).toEqual(['not sunny enough (2 spots)', 'dogs are not allowed here (1 spot)']);
  });
});

describe('measured snow depth anchors our snowpack (#234, ADR 0017)', () => {
  const reading = (over: Partial<StationPick> = {}): StationPick => ({
    source: 'synop',
    stationId: '11735',
    name: 'Praděd',
    elevM: 1490,
    depthCm: 30,
    at: '2026-11-29T06:00:00.000Z',
    role: 'anchor',
    ...over,
  });

  describe('which reading anchors', () => {
    const times = ['2026-11-29T05:00Z', '2026-11-29T06:00Z', '2026-11-29T07:00Z'];
    const ours = () => 20;

    it('places a reading in the UTC hour that holds it', () => {
      expect(hourOf(times, '2026-11-29T06:00:00.000Z')).toBe(1);
      expect(hourOf(times, '2026-11-29T06:59:00.000Z')).toBe(1);
      expect(hourOf(times, '2026-11-29T08:00:00.000Z')).toBe(-1);
    });

    it('an anchor near our depth anchors; one more than maxAnchorGapCm away doesn’t, and is marked far', () => {
      expect(stationAnchor(reading(), times, ours)).toEqual({ anchor: { hour: 1, depthCm: 30 }, note: { ...reading(), anchored: true } });
      expect(stationAnchor(reading({ depthCm: 60 }), times, ours)).toEqual({ anchor: { hour: 1, depthCm: 60 }, note: { ...reading({ depthCm: 60 }), anchored: true } }); // 40 cm: still in
      expect(stationAnchor(reading({ depthCm: 61 }), times, ours)).toEqual({ note: { ...reading({ depthCm: 61 }), anchored: false, far: true } });
      expect(stationAnchor(reading({ depthCm: 61 }), times, ours, withOverrides({ stations: { maxAnchorGapCm: 50 } })).anchor).toEqual({ hour: 1, depthCm: 61 });
    });

    it('a check never anchors, nor a reading outside the hours; no reading, nothing', () => {
      expect(stationAnchor(reading({ role: 'check' }), times, ours)).toEqual({ note: { ...reading({ role: 'check' }), anchored: false } });
      expect(stationAnchor(reading({ at: '2026-11-30T06:00:00.000Z' }), times, ours).anchor).toBeUndefined();
      expect(stationAnchor(undefined, times, ours)).toEqual({});
    });

    it('starts each side from the reading plus that side’s offset from the flat side, never below 0', () => {
      expect(sideAnchorCm(30, 14, 18)).toBe(26);
      expect(sideAnchorCm(30, 20, 18)).toBe(32);
      expect(sideAnchorCm(2, 10, 18)).toBe(0);
    });
  });

  describe('on made-up weather: thin snow by our model, more by the station', () => {
    // Both spots: 10 cm of cold snow on 25 Nov, then four dry, cloudy days at −6 °C: about 5 cm by Sunday,
    // under the grassy minimum (10 cm), so both are out for the splitboard. Praděd's station reads 30 cm.
    const hrs = Array.from({ length: 6 * 24 }, (_, i) => new Date(Date.UTC(2026, 10, 25, i)).toISOString().replace(':00:00.000Z', ':00Z'));
    const flat = (x: number) => hrs.map(() => x);
    const model = {
      snowfall_water_equivalent: hrs.map((_, h) => (h < 8 ? 1 : 0)),
      rain: flat(0),
      temperature_2m: hrs.map((_, h) => (h < 8 ? -8 : -6)),
      wind_speed_10m: flat(5),
      wind_gusts_10m: flat(10),
      cloud_cover: flat(100),
    };
    const synthetic: SpotSeries[] = grassyPair.map((s) => ({ id: s.id, times: hrs, values: { ecmwf_ifs: model, gfs_seamless: model } }));
    const sunday = (stations: StationPicks = {}) => picks(grassyPair, synthetic, { now: NOW, days: 2, top: 3, problems: [], stations }).ranked.splitboard['2026-11-29']!;

    it('without a reading both are out, too thin', () => {
      const ranked = sunday();
      expect(ranked.every((x) => x.excluded)).toBe(true);
      expect(ranked.find((x) => x.spotId === 'praded')!.reasons[0]).toMatch(/^5(\.\d)? cm of snow: too thin to ride on grassy ground$/);
    });

    it('Praděd’s reading moves it from out to ranked first, and its top’s line names the station, reading and day', () => {
      const ranked = sunday({ praded: { top: reading() } });
      expect(ranked.map((x) => [x.spotId, x.excluded])).toEqual([
        ['praded', false],
        ['szrenica', true],
      ]);
      expect(ranked[0]!.reasons).toContain('snow 30 cm at the top (run forward from Praděd’s 30 cm, 1490 m, Sun 29 Nov, SYNOP)');
    });

    it('a check, or a reading far from our model, leaves the ranking as it is and says so', () => {
      const without = sunday();
      expect(sunday({ praded: { top: reading({ role: 'check' }) } })).toEqual(without);
      expect(sunday({ praded: { top: reading({ depthCm: 80 }) } })).toEqual(without);
      const report = picks(grassyPair, synthetic, { now: NOW, days: 2, top: 3, problems: [], stations: { praded: { top: reading({ depthCm: 80 }) } } });
      expect(report.stations).toEqual({ praded: { top: { ...reading({ depthCm: 80 }), anchored: false, far: true } } });
    });

    it('a day before the reading’s hour stays ours alone: the model lifts it, no station named', () => {
      const days = spotDays(grassyPair.find((s) => s.id === 'praded')!, synthetic[0]!, ['2026-11-28', '2026-11-29'], DEFAULT_SCORING, undefined, undefined, [], [], { top: reading() });
      const [sat, sun] = [days.find((d) => d.date === '2026-11-28')!, days.find((d) => d.date === '2026-11-29')!];
      expect(sat.depth.source).toBeNull();
      expect(sat.depth.cm).toBeLessThan(10);
      expect(sun.depth).toEqual({ cm: 30, source: { kind: 'station', name: 'Praděd', elevM: 1490, at: '2026-11-29T06:00:00.000Z', source: 'synop', depthCm: 30 } });
      expect(sun.snowpack.depthCm).toBe(30);
      // Both days carry how the reading was used.
      expect(sat.stations).toEqual({ top: { ...reading(), anchored: true } });
    });

    it('anchors the base the same way, from the base station’s reading', () => {
      const praded = grassyPair.find((s) => s.id === 'praded')!;
      const base = (stations?: Parameters<typeof spotDays>[8]) =>
        spotDays(praded, { ...synthetic[0]!, elevationM: praded.topElevationM }, ['2026-11-29'], DEFAULT_SCORING, undefined, undefined, [], [], stations)[0]!.base!;
      expect(base().depthCm).toBeLessThan(10);
      const measured = reading({ stationId: '0-203-0-11733', source: 'chmi', name: 'Karlova Studánka', elevM: 795, depthCm: 18 });
      expect(base({ base: measured }).depthCm).toBe(18);
      // The top isn't anchored by a base reading.
      const days = spotDays(praded, synthetic[0]!, ['2026-11-29'], DEFAULT_SCORING, undefined, undefined, [], [], { base: measured });
      expect(days[0]!.depth.source).toBeNull();
      expect(days[0]!.stations).toEqual({ base: { ...measured, anchored: true } });
    });
  });

  describe('on made-up weather with sun on one side', () => {
    // As #68's: a cold night of snow into Sunday, then clear days at −2 °C; the reading on Monday at 06:00 UTC.
    const hrs = Array.from({ length: 6 * 24 }, (_, i) => new Date(Date.UTC(2026, 10, 25, i)).toISOString().replace(':00:00.000Z', ':00Z'));
    const storm = (h: number) => h >= 3 * 24 + 18 && h < 4 * 24 + 6;
    const w = {
      snowfall_water_equivalent: hrs.map((_, h) => (storm(h) ? 1.2 : 0)),
      rain: hrs.map(() => 0),
      temperature_2m: hrs.map((_, h) => (storm(h) ? -8 : -2)),
      wind_speed_10m: hrs.map(() => 5),
      wind_gusts_10m: hrs.map(() => 10),
      cloud_cover: hrs.map((_, h) => (storm(h) ? 100 : 0)),
    };
    const raw: SpotSeries = { id: 'praded', times: hrs, values: { ecmwf_ifs: w, gfs_seamless: w } };
    const praded = grassyPair.find((s) => s.id === 'praded')!;
    const monday = (exposure: Spot['exposure'], stations?: Parameters<typeof spotDays>[8]) =>
      spotDays({ ...praded, exposure }, raw, ['2026-11-30'], DEFAULT_SCORING, undefined, undefined, [], [], stations)[0]!.snowpack.depthCm;

    it('keeps the south side’s sun-settled offset from the flat side', () => {
      const [south, flatSide] = [monday(['S']), monday(['flat'])];
      expect(south).toBeLessThan(flatSide);
      const measured = { top: reading({ depthCm: 30, at: '2026-11-30T06:00:00.000Z' }) };
      expect(monday(['flat'], measured)).toBeCloseTo(30, 0);
      expect(monday(['S'], measured)).toBeCloseTo(30 + south - flatSide, 0);
    });
  });

  it('changes nothing without a usable reading: the recorded run ranks exactly as before', () => {
    const before = picks(two, series, { now: NOW, days: 3, top: 3, problems, coverage });
    const after = picks(two, series, { now: NOW, days: 3, top: 3, problems, coverage, stations: {} });
    expect(after).toEqual(before);
    expect(after.stations).toBeUndefined();
    // Kasprowy's checks are shown, never moving its scores.
    const checked = picks(two, series, { now: NOW, days: 3, top: 3, problems, coverage, stations: { 'kasprowy-wierch': { top: reading({ role: 'check', name: 'Kasprowy Wierch' }) } } });
    expect(checked.ranked).toEqual(before.ranked);
    expect(checked.stations?.['kasprowy-wierch']?.top?.anchored).toBe(false);
  });

  it('prints each reading under its pick, after the base line, with its source and date', () => {
    const score: Score = {
      spotId: 'praded',
      date: '2026-11-29',
      mode: 'lift',
      score: 65,
      excluded: false,
      scoreIfAllowed: null,
      failedRules: 0,
      facts: 0,
      notes: 1,
      confidence: 'high',
      confidenceWhy: null,
      avalancheLevel: 'unknown',
      reasons: ['avalanche level not available: check the bulletin before going'],
    };
    const out = formatPicks({
      generatedAt: NOW,
      spotNames: { praded: 'Praděd' },
      ranked: { lift: { '2026-11-29': [score] }, splitboard: {}, dog: {}, piste: {} },
      problems: [],
      coverage: [],
      top: 3,
      homeBase: false,
      facts: { praded: { '2026-11-29': { cloudPct: 0, sunFrom: null, sunTo: null, windKmh: 5, gustKmh: 10, tempMinC: -5, tempMaxC: -2, snowingCm: 0, rainMm: 0, snow: {}, base: { heightM: 800, depthCm: 18 } } } },
      stations: {
        praded: {
          top: { ...reading(), anchored: true },
          base: { ...reading({ source: 'chmi', name: 'Karlova Studánka', elevM: 795, depthCm: 18, at: '2026-11-27T06:00:00.000Z' }), anchored: false, far: true },
        },
      },
    });
    const lines = out.split('\n');
    const at = lines.findIndex((l) => l.includes('~ bottom 18 cm (800 m)'));
    expect(lines.slice(at + 1, at + 3)).toEqual([
      '       measured 30 cm · Praděd 1490 m · Sun 29 Nov (SYNOP)',
      '       measured 18 cm · Karlova Studánka 795 m · Fri 27 Nov (ČHMÚ) · far from our model',
    ]);
  });
});

describe('what’s open at a resort, through the pipeline (#252, ADR 0018)', () => {
  // Kasprowy closed, as on 14 Dec, read the afternoon before the recorded run (Fri 27 Nov, local).
  const closed: LiftStatus = {
    at: '2026-11-27T12:00:00.000Z',
    reportAt: null,
    status: 'closed',
    lifts: { open: 0, total: 3, list: [{ name: 'Kolej linowa Kasprowy Wierch', open: false, top: true }] },
    routes: { open: 0, total: 3, openKm: 0, totalKm: 7, list: [] },
  };
  const run = (liftStatus?: LiftStatusTable) => picks(two, series, { now: NOW, days: 3, top: 3, problems, coverage, ...(liftStatus && { liftStatus }) });
  const kasprowy = (r: ReturnType<typeof run>, mode: 'lift' | 'piste', date: string) => r.ranked[mode][date]!.find((x) => x.spotId === 'kasprowy-wierch')!;

  it('applies a status carried from its day for two days, marked so, then nothing', () => {
    const r = run({ 'kasprowy-wierch': closed });
    expect(kasprowy(r, 'lift', '2026-11-28').reasons[0]).toBe('no lift to the top running (status of Fri 27 Nov)');
    expect(kasprowy(r, 'piste', '2026-11-29').reasons[0]).toBe('resort closed (status of Fri 27 Nov)');
    // The third day is past the carry: scored as without a status.
    expect(kasprowy(r, 'lift', '2026-11-30')).toEqual(kasprowy(run(), 'lift', '2026-11-30'));
    expect(r.liftStatus).toEqual({ 'kasprowy-wierch': closed });
  });

  it('leaves out a status over 24 h old, never shown as current, with a problem line', () => {
    const r = run({ 'kasprowy-wierch': { ...closed, at: '2026-11-27T10:00:00.000Z' } });
    expect(r.ranked).toEqual(run().ranked);
    expect(r.liftStatus).toBeUndefined();
    expect(r.problems).toContain('LiftRadar Kasprowy Wierch: status of Fri 27 Nov, over 24 h old or ahead of the run: left out');
  });

  it('changes nothing without a status: the recorded run ranks exactly as before', () => {
    expect(run({})).toEqual(run());
  });
});

describe('the modelled loops, through the pipeline (#340)', () => {
  const praded = two.find((s) => s.id === 'praded')!;
  const loops = [{ steepestDeg: 24, aspects: ['N' as const], dogBan: true, startM: 900, topM: 1450 }];
  const run = (tours?: Record<string, typeof loops>) => picks(two, series, { now: NOW, days: 3, top: 3, problems, coverage, ...(tours && { tours }) });

  it('puts a spot’s loops, its number of sides and its top’s height on each of its days', () => {
    const [d] = spotDays(praded, series.find((x) => x.id === 'praded')!, ['2026-11-28'], DEFAULT_SCORING, undefined, undefined, [], [], {}, undefined, loops);
    expect(d!.tours).toEqual({ split: loops });
    expect(d!.spot).toMatchObject({ sides: praded.exposure.length, topM: praded.topElevationM });
    expect(spotDays(praded, series.find((x) => x.id === 'praded')!, ['2026-11-28'])[0]!.tours).toBeUndefined();
  });

  it('scores a spot with loops by them, and changes nothing without: the recorded run ranks exactly as before', () => {
    expect(run({})).toEqual(run());
    const prad = (r: ReturnType<typeof run>) => Object.values(r.ranked.dog).flat().filter((x) => x.spotId === 'praded');
    expect(prad(run({ praded: loops }))).not.toEqual(prad(run()));
    expect(run({ praded: loops }).ranked.lift).toEqual(run().ranked.lift);
  });
});

describe('the rain/snow split’s thresholds, on made-up weather (#243)', () => {
  // A night into Sunday 29 Nov. Praděd (1491 m): 2 mm an hour at −0.5 °C, under a freezing level 200 m above its
  // top, a cold valley under a slightly warmer layer, which the stations' snow days show is snow. Szrenica: 0.6 mm
  // an hour at −5 °C under a 500 m freezing level, snow either way. Dry and cloudy otherwise.
  const hrs = Array.from({ length: 6 * 24 }, (_, i) => new Date(Date.UTC(2026, 10, 25, i)).toISOString().replace(':00:00.000Z', ':00Z'));
  const night = (h: number) => h >= 3 * 24 + 18 && h < 4 * 24 + 6;
  const weather = (mm: number, c: number, fl: number) => ({
    precipitation: hrs.map((_, h) => (night(h) ? mm : 0)),
    rain: hrs.map((_, h) => (night(h) ? mm : 0)),
    snowfall_water_equivalent: hrs.map(() => 0),
    temperature_2m: hrs.map(() => c),
    freezing_level_height: hrs.map(() => fl),
    wind_speed_10m: hrs.map(() => 5),
    wind_gusts_10m: hrs.map(() => 10),
    cloud_cover: hrs.map(() => 60),
  });
  const series = (id: string, w: ReturnType<typeof weather>): SpotSeries => ({ id, times: hrs, elevationM: grassyPair.find((s) => s.id === id)!.topElevationM, values: { ecmwf_ifs: w, gfs_seamless: w } });
  const synthetic = [series('praded', weather(2, -0.5, 1491 + 200)), series('szrenica', weather(0.6, -5, 500))];
  const split = (s: ScoringSettings, weather = synthetic) => picks(grassyPair, weather, { now: NOW, days: 2, top: 3, problems: [] }, s).ranked.splitboard['2026-11-29']!;

  it('takes the cold night under a freezing level up to 400 m above as snow, which moves Praděd from out to first', () => {
    expect(DEFAULT_SCORING.split).toMatchObject({ snowBelowC: 1, freezingLevelMarginM: 400 });
    // Before: Praděd's night was rain, no snow on the ground, out like Szrenica (8 cm on grass).
    const before = split(withOverrides({ split: { snowBelowC: 0, freezingLevelMarginM: 0 } }));
    expect(before.find((x) => x.spotId === 'praded')!.reasons[0]).toBe('0 cm of snow: too thin to ride on grassy ground');
    expect(before.every((x) => x.excluded)).toBe(true);
    // Now it's snow: 13 cm new, enough to ride, and Praděd leads.
    const now = split(DEFAULT_SCORING);
    expect(now.map((x) => [x.spotId, x.excluded])).toEqual([
      ['praded', false],
      ['szrenica', true],
    ]);
    expect(now[0]!.reasons).toContain('snow 13 cm at the top');
  });

  it('keeps it rain when the freezing level is more than 400 m above: warm air aloft, a crust, not powder', () => {
    const warmAloft = [series('praded', weather(2, -0.5, 1491 + 600)), synthetic[1]!];
    expect(split(DEFAULT_SCORING, warmAloft).every((x) => x.excluded)).toBe(true);
  });
});
