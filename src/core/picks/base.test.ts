import { describe, expect, it } from 'vitest';
import catalogueJson from '../../../config/spots.json' with { type: 'json' };
import fixture from '../fixtures/open-meteo-forecast-past.json' with { type: 'json' };
import { type ForecastQuery, type SpotSeries, parseForecast } from '../open-meteo.ts';
import { DEFAULT_SCORING, localise } from '../scoring/index.ts';
import type { Catalogue, Spot } from '../spots.ts';
import { baseSeries, snowFromM, withBaseTemperatures } from './base.ts';
import { basePointQuery, formatPicks, picks, picksQuery, spotDays, withOurSplit } from './index.ts';

// The snow at a spot's base (#231, ADR 0016), on made-up weather: Szrenica, 690–1362 m.
const { spots } = catalogueJson as Catalogue;
const szrenica = spots.find((s) => s.id === 'szrenica')!;
const grassyPair = spots.filter((s) => s.id === 'praded' || s.id === 'szrenica');
/** The same spots with no base below the top: nothing computed at the base. */
const noBase = (xs: Spot[]) => xs.map((s) => ({ ...s, baseElevationM: s.topElevationM }));
const NOW = '2026-11-28T11:00:00Z';

describe('the base’s weather: the top’s, moved down (#231)', () => {
  const times = ['2026-12-11T08:00Z', '2026-12-11T09:00Z'];
  const top: SpotSeries = { id: 'szrenica', times, elevationM: 1362, values: { gfs_seamless: { temperature_2m: [-3, null], precipitation: [1, 1] }, knmi_harmonie_arome_europe: { snow_depth: [0.2, 0.2] } } };

  it('raises every model’s temperature by the lapse rate over the height between, keeps a missing one missing, and asks our split at the base', () => {
    const base = baseSeries(top, 1362, 690);
    expect(base.elevationM).toBe(690);
    expect(base.values.gfs_seamless!.temperature_2m![0]).toBeCloseTo(-3 + 0.65 * 6.72);
    expect(base.values.gfs_seamless!.temperature_2m![1]).toBeNull();
    // The same total: the top's model cell.
    expect(base.values.gfs_seamless!.precipitation).toEqual([1, 1]);
    expect(base.values.knmi_harmonie_arome_europe).toBe(top.values.knmi_harmonie_arome_europe);
    // The lapse rate is config.
    const steeper = { ...DEFAULT_SCORING, base: { lapseRateCPer100m: 1 } };
    expect(baseSeries(top, 1362, 690, steeper).values.gfs_seamless!.temperature_2m![0]).toBeCloseTo(-3 + 6.72);
  });
});

describe('the base’s own temperature at its base point (#236)', () => {
  const times = ['2026-12-11T08:00Z', '2026-12-11T09:00Z', '2026-12-11T10:00Z'];
  // Top −3 °C; the base point asked: a cold valley at −6 °C, then no value, then +2 °C.
  const top: SpotSeries = {
    id: 'szrenica',
    times,
    elevationM: 1362,
    values: { gfs_seamless: { temperature_2m: [-3, -3, -3], precipitation: [1, 1, 1] } },
    baseTemperature: { gfs_seamless: [-6, null, 2] },
  };

  it('takes the base point’s temperature where it has one, the top’s moved down where it hasn’t', () => {
    const t = baseSeries(top, 1362, 690).values.gfs_seamless!.temperature_2m!;
    expect(t[0]).toBe(-6); // the valley's cold, which no fixed rate gives
    expect(t[1]).toBeCloseTo(-3 + 0.65 * 6.72); // that hour missing: as before
    expect(t[2]).toBe(2);
    // The split at the base follows it: snow in the cold valley hour, rain at +2 °C.
    const split = withOurSplit({ ...baseSeries(top, 1362, 690), values: { gfs_seamless: { ...baseSeries(top, 1362, 690).values.gfs_seamless!, freezing_level_height: [800, 800, 800] } } }, DEFAULT_SCORING, { dropColdRain: false });
    expect(split.values.gfs_seamless!.snowfall_water_equivalent).toEqual([1, 0, 0]);
  });

  it('attaches the base points’ request to the top’s series by spot, and keeps the top’s moved down where the hours differ', () => {
    const main = { series: [{ id: 'szrenica', times, values: { gfs_seamless: { temperature_2m: [-3, -3, -3] } } }, { id: 'praded', times, values: {} }], problems: [], coverage: [] };
    const base = { series: [{ id: 'szrenica', times, values: { gfs_seamless: { temperature_2m: [-6, -5, -4] } } }, { id: 'praded', times: times.slice(1), values: { gfs_seamless: { temperature_2m: [1, 2] } } }], problems: [], coverage: [] };
    const out = withBaseTemperatures(main, base);
    expect(out.series[0]!.baseTemperature).toEqual({ gfs_seamless: [-6, -5, -4] });
    expect(out.series[1]).not.toHaveProperty('baseTemperature');
    expect(out.problems).toEqual([expect.stringMatching(/^praded: the base point's hours .* the top's temperature moved down instead$/)]);
    // A failed request: nothing attached, its problem line kept.
    const failed = withBaseTemperatures(main, { series: [], problems: ['Open-Meteo base temperature request failed: HTTP 500'], coverage: [] });
    expect(failed.series.every((x) => !('baseTemperature' in x))).toBe(true);
    expect(failed.problems).toEqual(['Open-Meteo base temperature request failed: HTTP 500']);
  });

  it('asks only the spots with a base point, there, at their bottom’s height, temperature only, on the top’s hours', () => {
    const q = basePointQuery(spots, 4);
    expect(q.variables).toEqual(['temperature_2m']);
    expect(q.locations.find((l) => l.id === 'szrenica')).toEqual({ id: 'szrenica', lat: 50.781746, lon: 15.420036, elevationM: 690 });
    expect(q.locations.some((l) => l.id === 'pilsko')).toBe(false);
    const main = picksQuery(spots, 4);
    expect([q.models, q.pastDays, q.forecastDays]).toEqual([main.models, main.pastDays, main.forecastDays]);
  });
});

describe('our split at the base (#231, ADR 0016)', () => {
  const times = ['2026-12-11T08:00Z'];
  // At the top, −6 °C under a 1,200 m freezing level: snow. At the base, 690 m, −1.6 °C, but 510 m under that
  // freezing level, beyond the split's 400 m margin (#243): rain.
  const gfs = { temperature_2m: [-6], freezing_level_height: [1200], precipitation: [1], rain: [0], snowfall_water_equivalent: [1] };
  // DMI: −1 °C at the top, its own split 0.2 mm rain and 0.8 mm snow; +3.4 °C at the base.
  const dmi = { temperature_2m: [-1], freezing_level_height: [1000], precipitation: [1], rain: [0.2], snowfall_water_equivalent: [0.8] };
  const top: SpotSeries = { id: 'szrenica', times, elevationM: 1362, values: { gfs_seamless: gfs, dmi_harmonie_arome_europe: dmi } };
  const base = withOurSplit(baseSeries(top, 1362, 690), DEFAULT_SCORING, { dropColdRain: false });

  it('makes it rain under a freezing level more than the margin above the base, though the base is below zero', () => {
    expect(withOurSplit(top).values.gfs_seamless!.snowfall_water_equivalent).toEqual([1]);
    expect(base.values.gfs_seamless!.rain).toEqual([1]);
    expect(base.values.gfs_seamless!.snowfall_water_equivalent).toEqual([0]);
  });

  it('lets snow fall up to 400 m under the freezing level, below +1 °C (#243: the stations’ snow days)', () => {
    // 310 m under a 1,000 m freezing level at −1.6 °C: snow now; it was rain under the old 0 m margin.
    const within = { ...top, values: { gfs_seamless: { ...gfs, freezing_level_height: [1000] } } };
    const at = withOurSplit(baseSeries(within, 1362, 690), DEFAULT_SCORING, { dropColdRain: false }).values.gfs_seamless!;
    expect([at.snowfall_water_equivalent, at.rain]).toEqual([[1], [0]]);
    // +0.5 °C under the freezing level: snow (below +1 °C); +1.5 °C: rain.
    const temp = (c: number) => {
      const t = { ...top, values: { gfs_seamless: { ...gfs, freezing_level_height: [700], temperature_2m: [c] } } };
      return withOurSplit(t, DEFAULT_SCORING).values.gfs_seamless!.snowfall_water_equivalent![0];
    };
    expect([temp(0.5), temp(1.5)]).toEqual([1, 0]);
  });

  it('turns DMI’s own snow to rain at a warm base, while the top keeps today’s DMI rule', () => {
    expect(base.values.dmi_harmonie_arome_europe!.rain).toEqual([1]);
    expect(base.values.dmi_harmonie_arome_europe!.snowfall_water_equivalent).toEqual([0]);
    // At the top: its cold rain dropped, its own snow kept (ADR 0014).
    const atTop = withOurSplit(top).values.dmi_harmonie_arome_europe!;
    expect(atTop.rain).toEqual([0]);
    expect(atTop.snowfall_water_equivalent).toEqual([0.8]);
    // The default is the top's rule, for every caller before #231.
    expect(withOurSplit(baseSeries(top, 1362, 690)).values.dmi_harmonie_arome_europe!.snowfall_water_equivalent).toEqual([0.8]);
  });
});

describe('snow falls down to (#231)', () => {
  // Four hours of 11 Dec, local: snowing, snowing, a trace, snowing without any freezing level.
  const times = ['2026-12-11T08:00Z', '2026-12-11T09:00Z', '2026-12-11T10:00Z', '2026-12-11T11:00Z'];
  const series: SpotSeries = {
    id: 'szrenica',
    times,
    values: {
      ecmwf_ifs: { freezing_level_height: [null, null, null, null] },
      gfs_seamless: { freezing_level_height: [1000, 1200, 400, null] },
      icon_d2: { freezing_level_height: [1100, 1300, 400, null] },
    },
  };
  const snow = [0.5, 0.5, 0.1, 0.5];
  const local = localise(times, DEFAULT_SCORING);
  const heights = { baseM: 690, topM: 1362 };
  const at = (over: Partial<typeof heights> = {}, marginM = 0, date = '2026-12-11') =>
    snowFromM(series, snow, local, date, { ...heights, ...over }, 0.3, { ...DEFAULT_SCORING, split: { ...DEFAULT_SCORING.split, freezingLevelMarginM: marginM } });

  it('takes the median of the snowing hours’ median freezing levels, minus the split’s margin, rounded to 50 m', () => {
    expect(at()).toBe(1150); // 1050 and 1250; the trace and the hour without a level don't count
    expect(at({}, 300)).toBe(850);
    expect(at({}, 120)).toBe(1050); // 1030 m
  });

  it('keeps it between the base and the top, after rounding, so it never lands outside them', () => {
    expect(at({ baseM: 1200 })).toBe(1200);
    expect(at({ topM: 1100 })).toBe(1100);
    // 1150 − 470 = 680 m rounds to 700 m, below a 710 m base: the base, never 700.
    expect(at({ baseM: 710 }, 470)).toBe(710);
    // 1150 − 550 = 600 m, under a 690 m base: 690, never rounded up to 700.
    expect(at({ baseM: 690 }, 550)).toBe(690);
    // 1150 m over a 1140 m top: the top, never rounded up to 1150.
    expect(at({ topM: 1140 })).toBe(1140);
  });

  it('is the higher of the split’s two lines: the freezing level less the margin, and where the air warms past snowBelowC (#243)', () => {
    // −2 °C at a 1,362 m top warms past +1 °C 3 °C ÷ 0.65 °C per 100 m lower: 900 m, above the freezing level's 1150 − 400 = 750 m.
    const withTemp: SpotSeries = { ...series, values: { ...series.values, gfs_seamless: { ...series.values.gfs_seamless!, temperature_2m: [-2, -2, -2, -2] } } };
    expect(snowFromM(withTemp, snow, local, '2026-12-11', heights, 0.3)).toBe(900);
    // Colder, the freezing level decides: −9 °C would reach +1 °C below the base.
    const cold: SpotSeries = { ...series, values: { ...series.values, gfs_seamless: { ...series.values.gfs_seamless!, temperature_2m: [-9, -9, -9, -9] } } };
    expect(snowFromM(cold, snow, local, '2026-12-11', heights, 0.3)).toBe(750);
  });

  it('draws the air’s line between the top’s and the base point’s temperatures where there is one (#236)', () => {
    const at = (topC: number, baseC: number) => {
      const t: SpotSeries = {
        ...series,
        values: { ...series.values, gfs_seamless: { ...series.values.gfs_seamless!, temperature_2m: [topC, topC, topC, topC] } },
        baseTemperature: { gfs_seamless: [baseC, baseC, baseC, baseC] },
      };
      return snowFromM(t, snow, local, '2026-12-11', heights, 0.3);
    };
    // −2 °C at 1362 m, +4 °C at 690 m: +1 °C halfway down, 1026 m, above the freezing level's 750 m.
    expect(at(-2, 4)).toBe(1050);
    // A cold valley, the base still below +1 °C: the air doesn't stop the snow; the freezing level decides.
    expect(at(-2, -4)).toBe(750);
  });

  it('is absent on a day without a snowing hour', () => {
    expect(at({}, 0, '2026-12-12')).toBeUndefined();
    expect(snowFromM(series, [0.1, 0.1, 0.1, 0.1], local, '2026-12-11', heights, 0.3)).toBeUndefined();
  });
});

describe('the base on a spot’s days, on made-up weather (#231)', () => {
  // A night storm into Sunday 29 Nov at both spots: 1.2 mm an hour at −2 °C at the top under a 900 m freezing
  // level. Snow at the top; at the base the same total falls as rain (+2.4 °C at Szrenica's, under that level).
  const hrs = Array.from({ length: 6 * 24 }, (_, i) => new Date(Date.UTC(2026, 10, 25, i)).toISOString().replace(':00:00.000Z', ':00Z'));
  const storm = (h: number) => h >= 3 * 24 + 18 && h < 4 * 24 + 6; // 28 Nov 18:00Z – 29 Nov 06:00Z
  const w = {
    precipitation: hrs.map((_, h) => (storm(h) ? 1.2 : 0)),
    rain: hrs.map(() => 0),
    snowfall_water_equivalent: hrs.map((_, h) => (storm(h) ? 1.2 : 0)),
    temperature_2m: hrs.map(() => -2),
    freezing_level_height: hrs.map(() => 900),
    wind_speed_10m: hrs.map(() => 5),
    wind_gusts_10m: hrs.map(() => 10),
    cloud_cover: hrs.map(() => 100),
  };
  const at = (id: string): SpotSeries => ({ id, times: hrs, elevationM: grassyPair.find((s) => s.id === id)!.topElevationM, values: { ecmwf_ifs: w, gfs_seamless: w } });
  const synthetic = [at('praded'), at('szrenica')];
  const sunday = spotDays(szrenica, at('szrenica'), ['2026-11-29'])[0]!;

  it('reads snow at the top and none at a warm base, the same total falling as rain', () => {
    expect(sunday.snowpack.depthCm).toBeGreaterThan(5);
    expect(sunday.base).toEqual({ heightM: 690, depthCm: 0, snowFromM: 900 });
    // Colder, the base gets snow too, never more than the top.
    const cold = { ...w, temperature_2m: hrs.map(() => -9), freezing_level_height: hrs.map(() => 300) };
    const colder = spotDays(szrenica, { ...at('szrenica'), values: { ecmwf_ifs: cold, gfs_seamless: cold } }, ['2026-11-29'])[0]!;
    expect(colder.base!.depthCm).toBeGreaterThan(0);
    expect(colder.base!.depthCm).toBeLessThanOrEqual(Math.round(colder.snowpack.depthCm));
    expect(colder.base!.snowFromM).toBe(690); // 300 m rounded, then kept at the base
  });

  it('prints the base’s snow under each pick in the report, approximate (#231)', () => {
    const report = picks(grassyPair, synthetic, { now: NOW, days: 3, top: 3, problems: [] });
    const text = formatPicks(report).split('\n');
    const lead = report.ranked.piste['2026-11-29']![0]!;
    const at = text.findIndex((l) => /^ {4}1\. /.test(l) && l.includes(report.spotNames[lead.spotId]!) && text.slice(0, text.indexOf(l)).includes('PISTE'));
    const base = report.facts![lead.spotId]!['2026-11-29']!.base!;
    expect(text[at + 1]).toBe(`       ~ bottom ${base.depthCm} cm (${base.heightM} m) · snow from ~${base.snowFromM} m`);
    // A spot without a base below its top: no line.
    expect(formatPicks(picks(noBase(grassyPair), synthetic, { now: NOW, days: 3, top: 3, problems: [] }))).not.toContain('~ bottom');
  });

  it('has no base for a spot without one below its top', () => {
    expect(spotDays(noBase([szrenica])[0]!, at('szrenica'), ['2026-11-29'])[0]).not.toHaveProperty('base');
  });

  it('never changes a score, a reason or the ranking: on this weather and on the recorded response', () => {
    const run = (xs: Spot[], series: SpotSeries[], now = NOW) => picks(xs, series, { now, days: 3, top: 3, problems: [] });
    const withBase = run(grassyPair, synthetic);
    expect(withBase.facts!.szrenica!['2026-11-29']!.base).toEqual({ heightM: 690, depthCm: 0, snowFromM: 900 });
    const without = run(noBase(grassyPair), synthetic);
    expect(without.facts!.szrenica!['2026-11-29']).not.toHaveProperty('base');
    expect(withBase.ranked).toEqual(without.ranked);
    // The response recorded on 2026-11-28 for Praděd and Kasprowy Wierch, as picks.test.ts reads it.
    const two = spots.filter((s) => s.id === 'praded' || s.id === 'kasprowy-wierch');
    const query: ForecastQuery = { ...picksQuery(two), pastDays: 5, models: ['ecmwf_ifs025', 'gfs_seamless', 'icon_d2'] };
    const { series } = parseForecast(fixture, query);
    const recorded = run(two, series);
    expect(recorded.facts!.praded!['2026-11-28']!.base!.heightM).toBe(800);
    expect(recorded.ranked).toEqual(run(noBase(two), series).ranked);
  });
});
