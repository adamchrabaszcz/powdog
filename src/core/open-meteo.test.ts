import { describe, expect, it } from 'vitest';
import ensembleFixture from './fixtures/open-meteo-ensemble.json' with { type: 'json' };
import forecastFixture from './fixtures/open-meteo-forecast.json' with { type: 'json' };
import {
  type EnsembleQuery,
  type ForecastQuery,
  ensembleUrl,
  forecastUrl,
  mergeSeries,
  parseEnsemble,
  parseForecast,
} from './open-meteo.ts';

// The fixtures are real responses recorded on 2026-11-27 for Praděd and Kasprowy Wierch.
const locations = [
  { id: 'praded', lat: 50.083, lon: 17.231, elevationM: 1491 },
  { id: 'kasprowy-wierch', lat: 49.232, lon: 19.982, elevationM: 1987 },
];
const forecastQuery: ForecastQuery = {
  locations,
  variables: ['snowfall', 'temperature_2m', 'wind_speed_10m', 'freezing_level_height', 'cloud_cover'],
  models: ['ecmwf_ifs025', 'gfs_seamless', 'icon_d2'],
  forecastDays: 2,
};
const ensembleQuery: EnsembleQuery = { locations, variables: ['snowfall'], model: 'ecmwf_ifs025', forecastDays: 2 };

/** Splits a URL into its base and decoded query parameters (core code has no URL global). */
function parse(u: string): { base: string; params: Map<string, string> } {
  const [base = '', query = ''] = u.split('?');
  const params = new Map(query.split('&').map((p) => p.split('=').map(decodeURIComponent) as [string, string]));
  return { base, params };
}

describe('forecastUrl', () => {
  it('asks for all spots in one request, at their summit elevation, in UTC', () => {
    const { base, params } = parse(forecastUrl({ ...forecastQuery, pastDays: 92 }));
    expect(base).toBe('https://api.open-meteo.com/v1/forecast');
    expect(params.get('latitude')).toBe('50.083,49.232');
    expect(params.get('longitude')).toBe('17.231,19.982');
    expect(params.get('elevation')).toBe('1491,1987');
    expect(params.get('models')).toBe('ecmwf_ifs025,gfs_seamless,icon_d2');
    expect(params.get('past_days')).toBe('92');
    expect(params.get('timezone')).toBe('GMT');
  });

  it('leaves out past_days when not asked for', () => {
    expect(parse(forecastUrl(forecastQuery)).params.has('past_days')).toBe(false);
  });
});

describe('ensembleUrl', () => {
  it('uses the ensemble API with one model', () => {
    const { base, params } = parse(ensembleUrl(ensembleQuery));
    expect(base).toBe('https://ensemble-api.open-meteo.com/v1/ensemble');
    expect(params.get('models')).toBe('ecmwf_ifs025');
  });
});

describe('parseForecast', () => {
  const { series, problems } = parseForecast(forecastFixture, forecastQuery);

  it('returns one series per spot, in request order', () => {
    expect(series.map((s) => s.id)).toEqual(['praded', 'kasprowy-wierch']);
  });

  it('returns hourly UTC times', () => {
    expect(series[0]!.times).toHaveLength(48);
    expect(series[0]!.times[0]).toBe('2026-11-27T00:00Z');
  });

  it('reads each model separately', () => {
    const praded = series[0]!.values;
    expect(praded.ecmwf_ifs025?.snowfall?.[0]).toBe(0.49);
    expect(praded.gfs_seamless?.snowfall?.[0]).toBe(0.42);
    expect(praded.icon_d2?.temperature_2m?.[0]).toBe(-9.9);
  });

  it('keeps a model with no data as nulls and reports it, never as zero', () => {
    expect(series[0]!.values.ecmwf_ifs025?.freezing_level_height?.every((v) => v === null)).toBe(true);
    expect(problems).toContain('praded: freezing_level_height from ecmwf_ifs025 is empty');
  });

  it('reports a variable the response does not have', () => {
    const r = parseForecast(forecastFixture, { ...forecastQuery, variables: ['snowfall', 'rain'] });
    expect(r.problems).toContain('praded: rain from gfs_seamless is missing');
    expect(r.series[0]!.values.gfs_seamless?.rain).toHaveLength(48);
  });

  it('reads a single-location response, which is an object without model suffixes', () => {
    const single = {
      elevation: 1491,
      hourly: { time: ['2026-11-27T00:00', '2026-11-27T01:00'], snowfall: [1.5, 0] },
    };
    const r = parseForecast(single, { locations: [locations[0]!], variables: ['snowfall'], models: ['gfs_seamless'], forecastDays: 1 });
    expect(r.problems).toEqual([]);
    expect(r.series[0]!.values.gfs_seamless?.snowfall).toEqual([1.5, 0]);
  });

  it('reports a gap in the middle with a count', () => {
    const gappy = { hourly: { time: ['2026-11-27T00:00', '2026-11-27T01:00', '2026-11-27T02:00'], snowfall: [1, null, 2] } };
    const r = parseForecast(gappy, { locations: [locations[0]!], variables: ['snowfall'], models: ['gfs_seamless'], forecastDays: 1 });
    expect(r.problems).toEqual(['praded: snowfall from gfs_seamless has 1 of 3 hours missing']);
    expect(r.coverage).toEqual([]);
  });

  describe('model coverage (#98)', () => {
    const times = ['2026-11-27T00:00', '2026-11-27T01:00', '2026-11-27T02:00', '2026-11-27T03:00'];
    const two = (a: (number | null)[] | undefined, b: (number | null)[] | undefined) => ({
      hourly: { time: times, ...(a ? { snowfall_icon_d2: a, rain_icon_d2: a } : {}), ...(b ? { snowfall_gfs_seamless: b, rain_gfs_seamless: b } : {}) },
    });
    const q = { locations: [locations[0]!], variables: ['snowfall', 'rain'] as const, models: ['icon_d2', 'gfs_seamless'] as const, forecastDays: 1 };
    // A made-up table: here ICON-D2 doesn't reach Praděd, may start late, and its forecast ends 1–2 h after the run.
    const expected = { icon_d2: { notAt: ['praded'], pastStartsWithinDays: 1, forecastEndsHours: { min: 1, max: 2 } } };
    const now = '2026-11-27T00:30Z';
    const parse = (raw: unknown, opts: Parameters<typeof parseForecast>[2] = { now, expected }) =>
      parseForecast(raw, { ...q, variables: [...q.variables], models: [...q.models] }, opts);

    it('records a model listed as not covering a spot as outside its area, not as a problem per variable', () => {
      const r = parse(two(undefined, [1, 1, 1, 1]));
      expect(r.problems).toEqual([]);
      expect(r.coverage).toEqual([{ spotId: 'praded', model: 'icon_d2', kind: 'area' }]);
    });

    it('records a late start and an end where the model’s forecast normally ends as its range', () => {
      const r = parse(two([null, 1, 1, null], [1, 1, 1, 1]));
      expect(r.problems).toEqual([]);
      expect(r.coverage).toEqual([{ spotId: 'praded', model: 'icon_d2', kind: 'range', from: '2026-11-27T01:00Z', to: '2026-11-27T02:00Z' }]);
    });

    it('keeps a model missing at a spot it covers as a problem (#103 review)', () => {
      const r = parse(two(undefined, [1, 1, 1, 1]), { now, expected: { icon_d2: { notAt: [], pastStartsWithinDays: 1 } } });
      expect(r.coverage).toEqual([]);
      expect(r.problems).toEqual(['praded: snowfall from icon_d2 is missing', 'praded: rain from icon_d2 is missing']);
    });

    it('keeps a global model gone everywhere as a problem, never as "outside its area" (#103 review)', () => {
      const r = parse(two([1, 1, 1, 1], undefined));
      expect(r.coverage).toEqual([]);
      expect(r.problems).toEqual(['praded: snowfall from gfs_seamless is missing', 'praded: rain from gfs_seamless is missing']);
    });

    it('keeps a forecast cut short as a problem: a global model, or a regional one ending too early (#103 review)', () => {
      expect(parse(two([1, 1, 1, 1], [1, 1, null, null])).problems).toHaveLength(2); // GFS isn't listed: no early end
      const tooEarly = parse(two([1, null, null, null], [1, 1, 1, 1])); // ICON-D2 ends 0.5 h after the run, not 1–2 h
      expect(tooEarly.coverage).toEqual([]);
      expect(tooEarly.problems).toHaveLength(2);
      expect(parse(two([1, 1, 1, null], [1, 1, 1, 1]), { expected }).problems).toHaveLength(2); // no run time: can't tell
    });

    it('keeps a gap in the middle as a problem for each variable', () => {
      const r = parse(two([1, null, 1, 1], [1, 1, 1, 1]));
      expect(r.coverage).toEqual([]);
      expect(r.problems).toEqual(['praded: snowfall from icon_d2 has 1 of 4 hours missing', 'praded: rain from icon_d2 has 1 of 4 hours missing']);
    });

    it('keeps it as a problem when only some variables are missing, or their ranges differ', () => {
      const someMissing = { hourly: { time: times, snowfall_icon_d2: [1, 1, 1, 1], snowfall_gfs_seamless: [1, 1, 1, 1], rain_gfs_seamless: [1, 1, 1, 1] } };
      expect(parse(someMissing).problems).toEqual(['praded: rain from icon_d2 is missing']);
      const differ = { hourly: { time: times, snowfall_icon_d2: [1, 1, 1, null], rain_icon_d2: [1, 1, null, null], snowfall_gfs_seamless: [1, 1, 1, 1], rain_gfs_seamless: [1, 1, 1, 1] } };
      expect(parse(differ).coverage).toEqual([]);
      expect(parse(differ).problems).toHaveLength(2);
    });

    it('never treats a series of the wrong length as coverage', () => {
      const short = { hourly: { time: times, snowfall_icon_d2: [1, 1], rain_icon_d2: [1, 1], snowfall_gfs_seamless: [1, 1, 1, 1], rain_gfs_seamless: [1, 1, 1, 1] } };
      const r = parse(short);
      expect(r.coverage).toEqual([]);
      expect(r.problems).toContain('praded: snowfall from icon_d2 has 2 values for 4 hours');
      expect(r.problems).toContain('praded: snowfall from icon_d2 has 2 of 4 hours missing');
    });
  });

  it.each([
    ['short', [1], [1, null], ['praded: snowfall from gfs_seamless has 1 values for 2 hours', 'praded: snowfall from gfs_seamless has 1 of 2 hours missing']],
    ['long', [1, 2, 3], [1, 2], ['praded: snowfall from gfs_seamless has 3 values for 2 hours']],
  ])('fits a %s series to the times and reports it', (_label, snowfall, expected, expectedProblems) => {
    const raw = { hourly: { time: ['2026-11-27T00:00', '2026-11-27T01:00'], snowfall } };
    const r = parseForecast(raw, { locations: [locations[0]!], variables: ['snowfall'], models: ['gfs_seamless'], forecastDays: 1 });
    expect(r.series[0]!.values.gfs_seamless?.snowfall).toEqual(expected);
    expect(r.problems).toEqual(expectedProblems);
  });

  it('reports an Open-Meteo error and returns no series', () => {
    const r = parseForecast({ error: true, reason: 'Parameter elevation is out of range' }, forecastQuery);
    expect(r.series).toEqual([]);
    expect(r.problems).toEqual(['Open-Meteo error: Parameter elevation is out of range']);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'Bad Gateway'],
    ['nulls in the list', [null, null]],
    ['one null in the list', [forecastFixture[0], null]],
  ])('reports %s as no usable data instead of crashing', (_label, body) => {
    const r = parseForecast(body, forecastQuery);
    expect(r.series).toEqual([]);
    expect(r.problems).toEqual(['Open-Meteo returned no usable data']);
    expect(parseEnsemble(body, ensembleQuery).problems).toEqual(['Open-Meteo returned no usable data']);
  });

  it('reports a single null for a one-spot query instead of crashing', () => {
    const r = parseForecast(null, { ...forecastQuery, locations: [locations[0]!] });
    expect(r.problems).toEqual(['Open-Meteo returned no usable data']);
  });

  it('reports a response for the wrong number of spots', () => {
    const r = parseForecast([forecastFixture[0]], forecastQuery);
    expect(r.series).toEqual([]);
    expect(r.problems).toEqual(['expected 2 locations, got 1']);
  });

  it('reports a forecast taken at a different height than asked', () => {
    const r = parseForecast(forecastFixture, { ...forecastQuery, locations: [{ ...locations[0]!, elevationM: 1200 }, locations[1]!] });
    expect(r.problems).toContain('praded: forecast is for 1491 m, not the requested 1200 m');
  });
});

describe('mergeSeries: a second request’s models per spot (#119)', () => {
  const times = ['2026-12-05T06:00Z', '2026-12-05T07:00Z'];
  const main = {
    series: [{ id: 'szrenica', times, values: { icon_d2: { snow_depth: [0.33, 0.33] } } }, { id: 'praded', times, values: {} }],
    problems: ['a'],
    coverage: [{ spotId: 'szrenica', model: 'icon_d2' as const, kind: 'area' as const }],
  };

  it('adds the second request’s models where the hours match, with the problems and coverage of both', () => {
    const extra = { series: [{ id: 'szrenica', times, values: { knmi_harmonie_arome_europe: { snow_depth: [0.28, 0.28] } } }], problems: ['b'], coverage: [] };
    const out = mergeSeries(main, extra);
    expect(out.series[0]!.values).toEqual({ icon_d2: { snow_depth: [0.33, 0.33] }, knmi_harmonie_arome_europe: { snow_depth: [0.28, 0.28] } });
    expect(out.series[1]).toEqual(main.series[1]); // nothing for Praděd: unchanged
    expect(out.problems).toEqual(['a', 'b']);
    expect(out.coverage).toEqual(main.coverage);
  });

  it('leaves the second request’s models out where the hours differ, and says so', () => {
    const extra = { series: [{ id: 'szrenica', times: times.slice(1), values: { knmi_harmonie_arome_europe: { snow_depth: [0.28] } } }], problems: [], coverage: [] };
    const out = mergeSeries(main, extra);
    expect(out.series[0]!.values).toEqual(main.series[0]!.values);
    expect(out.problems[1]).toMatch(/^szrenica: the second request's hours .* differ/);
  });

  it('keeps the first request whole when the second brought nothing', () => {
    expect(mergeSeries(main, { series: [], problems: ['failed'], coverage: [] }).series).toEqual(main.series);
  });
});

describe('parseEnsemble', () => {
  const { series, problems } = parseEnsemble(ensembleFixture, ensembleQuery);

  it('returns the control run and 50 members per variable', () => {
    expect(series[0]!.members.snowfall).toHaveLength(51);
    expect(series[0]!.members.snowfall?.[0]).toHaveLength(48);
    expect(problems).toEqual([]);
  });

  it('reports a variable without members', () => {
    const r = parseEnsemble(ensembleFixture, { ...ensembleQuery, variables: ['rain'] });
    expect(r.problems).toContain('praded: rain ensemble has no members');
  });

  it('takes a horizon ending within the last day as the end, not a gap; a gap before it stays a problem (#142)', () => {
    const withHours = (f: (v: unknown[]) => unknown[]) => {
      const body = JSON.parse(JSON.stringify(ensembleFixture)) as { hourly: Record<string, unknown[]> }[];
      for (const loc of body) for (const k of Object.keys(loc.hourly)) if (k.startsWith('snowfall')) loc.hourly[k] = f(loc.hourly[k]!);
      return parseEnsemble(body, ensembleQuery);
    };
    const ends = withHours((v) => v.map((x, i) => (i >= v.length - 11 ? null : x)));
    expect(ends.problems).toEqual([]);
    expect(ends.series[0]!.members.snowfall?.[0]?.at(-1)).toBeNull();
    expect(withHours((v) => v.map((x, i) => (i === 5 ? null : x))).problems).toContain('praded: snowfall ensemble control has 1 of 48 hours missing');
    expect(withHours((v) => v.map((x, i) => (i >= 20 ? null : x))).problems).toContain('praded: snowfall ensemble control has 28 of 48 hours missing');
  });
});
