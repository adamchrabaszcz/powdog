import { Ajv2020 } from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import catalogueJson from '../../config/spots.json' with { type: 'json' };
import stationsJson from '../../config/stations.json' with { type: 'json' };
import schema from '../../config/stations.schema.json' with { type: 'json' };
import type { Catalogue } from './spots.ts';
import {
  HEIGHTS,
  STATION_FIELDS,
  STATION_ROLES,
  STATION_SOURCES,
  type Station,
  type StationCatalogue,
  type StationNote,
  chmiUrls,
  geosphereUrl,
  latestUsable,
  measuredWords,
  notesFor,
  ogimetUrl,
  parseChmiDaily,
  parseGeosphere,
  parseSynop,
  pickReadings,
  readingDay,
  stationProblems,
  synopBlocks,
  synopSnowCm,
} from './stations.ts';

// Measured snow depth (#234, ADR 0017): the catalogue, each source's answer, and which reading is used.

const { spots } = catalogueJson as Catalogue;
const catalogue = stationsJson as StationCatalogue;
const validate = new Ajv2020({ allErrors: true, strict: false }).compile(schema);
/** Labská bouda for Szrenica's top, as an anchor unless `over` says otherwise (the catalogue has it check only). */
const entry = (over: Partial<Station> = {}): Station => ({ ...catalogue.stations[0]!, role: 'anchor', ...over });

describe('config/stations.json', () => {
  it('matches the schema', () => {
    expect(validate(catalogue)).toBe(true);
    expect(validate.errors ?? []).toEqual([]);
  });

  it('names only real spots, and every anchor keeps the siting rule: ≤ 15 km and ±150 m, one per height', () => {
    expect(stationProblems(catalogue, spots)).toEqual([]);
  });

  it('anchors where ADR 0017 says, and leaves the wind-cleared ridges and far stations to check only', () => {
    const anchored = catalogue.stations.filter((s) => s.role === 'anchor').map((s) => `${s.spotId} ${s.height}`);
    expect(anchored).toHaveLength(15);
    const checks = catalogue.stations.filter((s) => s.role === 'check').map((s) => `${s.spotId} ${s.height}`);
    // Labská bouda drifts (ADR 0017; −27 cm in #100's sample): it checks Szrenica's top, never anchors it (#238 review).
    expect(checks.sort()).toEqual(
      ['szrenica top', 'sniezka-lomniczka top', 'kasprowy-wierch top', 'kasprowy-wierch base', 'hala-gasienicowa top', 'kitzsteinhorn top', 'krippenstein base', 'snieznik base'].sort(),
    );
    // Model-only: no station stands for them.
    for (const id of ['pilsko', 'skrzyczne', 'stubai-glacier']) expect(catalogue.stations.some((s) => s.spotId === id), id).toBe(false);
  });

  it('has the same fields and lists as the schema', () => {
    const props = schema.$defs.station.properties;
    expect([...STATION_FIELDS].sort()).toEqual(Object.keys(props).sort());
    expect([...STATION_SOURCES]).toEqual(props.source.enum);
    expect([...HEIGHTS]).toEqual(props.height.enum);
    expect([...STATION_ROLES]).toEqual(props.role.enum);
  });
});

describe('stationProblems', () => {
  it('finds an unknown spot, a far or high anchor and two anchors for one height; a far check is fine', () => {
    const szrenica = spots.find((s) => s.id === 'szrenica')!;
    expect(stationProblems({ stations: [entry({ spotId: 'nowhere' })] }, spots)).toEqual(['Labská bouda: no spot nowhere']);
    expect(stationProblems({ stations: [entry({ lat: szrenica.lat + 0.2 })] }, spots)[0]).toMatch(/szrenica top: Labská bouda is 2\d\.\d km away/);
    expect(stationProblems({ stations: [entry({ elevM: 1100 })] }, spots)).toEqual(['szrenica top: Labská bouda is -262 m from the top']);
    expect(stationProblems({ stations: [entry(), entry()] }, spots)).toEqual(['szrenica top: two anchors']);
    expect(stationProblems({ stations: [entry({ role: 'check', elevM: 500, lat: 51 })] }, spots)).toEqual([]);
  });

  it('rejects an unknown source or role in the schema', () => {
    expect(validate({ stations: [{ ...entry(), source: 'euregio' }] })).toBe(false);
    expect(validate({ stations: [{ ...entry(), role: 'maybe' }] })).toBe(false);
  });
});

describe('SYNOP via OGIMET', () => {
  const line = (wmo: string, date: string, hh: string, section333: string | null) => {
    const [y, m, d] = date.split('-');
    return `${wmo},${y},${m},${d},${hh},00,AAXX ${d}${hh}1 ${wmo} 46/// /3108 11045 21058 39001 40205 5//// 70322${section333 === null ? '' : ` 333 ${section333}`} 555 1/004==`;
  };

  it('reads 4E’sss in section 333: the depth, 997 and 998 as 0, 999 as no reading', () => {
    expect(synopSnowCm(line('11735', '2026-12-09', '06', '11021 21070 41045').slice(19))).toBe(45);
    expect(synopSnowCm('AAXX 09061 11735 46/// 333 41997=')).toBe(0);
    expect(synopSnowCm('AAXX 09061 11735 46/// 333 47998=')).toBe(0);
    expect(synopSnowCm('AAXX 09061 11735 46/// 333 41999=')).toBeNull();
  });

  it('gives no reading, never 0, without the group, without section 333, or with a broken group', () => {
    expect(synopSnowCm('AAXX 09061 11735 46/// 333 11021 21070 55300 0//// 41234 555 1/004=')).toBeNull(); // a radiation group after 55SSS
    expect(synopSnowCm('AAXX 09061 11735 46/// 11045 21058=')).toBeNull();
    expect(synopSnowCm('AAXX 09061 11735 46/// 333 410 45=')).toBeNull();
    expect(synopSnowCm('AAXX 09061 11735 46/// 333 4104x=')).toBeNull();
    // The section ends at 555: a 4 group in it isn't the depth.
    expect(synopSnowCm('AAXX 09061 11735 46/// 333 11021 555 41045=')).toBeNull();
  });

  it('keeps the 06 UTC reports only, the last line of a date winning, by station', () => {
    const text = [
      'some header the server sends',
      line('11735', '2026-12-08', '06', '41040'),
      line('11735', '2026-12-09', '00', '41099'),
      line('11735', '2026-12-09', '06', '41044'),
      line('11735', '2026-12-09', '06', '41046'), // a correction
      line('11643', '2026-12-09', '06', null), // no section 333: no reading
      line('11916', '2026-12-09', '06', '40053'),
    ].join('\n');
    expect(parseSynop(text)).toEqual({
      '11735': [
        { depthCm: 40, at: '2026-12-08T06:00:00.000Z' },
        { depthCm: 46, at: '2026-12-09T06:00:00.000Z' },
      ],
      '11643': [],
      '11916': [{ depthCm: 53, at: '2026-12-09T06:00:00.000Z' }],
    });
    // A later line without the group takes the date's reading away: the last one wins.
    expect(parseSynop([line('11735', '2026-12-09', '06', '41044'), line('11735', '2026-12-09', '06', '11021')].join('\n'))).toEqual({ '11735': [] });
  });

  it('asks for a block from 06 UTC four days back to now', () => {
    expect(ogimetUrl('12', Date.parse('2026-12-11T10:17:00Z'))).toBe('https://www.ogimet.com/cgi-bin/getsynop?block=12&begin=202612070600&end=202612111017');
    expect(synopBlocks(catalogue.stations)).toEqual(['11', '12']);
  });
});

describe('ČHMÚ daily files', () => {
  const file = (rows: unknown[]) => ({ data: { type: 'DataCollection', data: { header: 'STATION,ELEMENT,VTYPE,DT,VAL,FLAG,QUALITY', values: rows } } });
  const wsi = '0-203-0-11640';

  it('reads the total snow depth (SCE) at each row’s time, a number of 0 or more only', () => {
    const parsed = parseChmiDaily(
      file([
        [wsi, 'SCE', '06:00', '2026-12-08T06:00:00Z', 40, '', 0],
        [wsi, 'SNO', '06:00', '2026-12-08T06:00:00Z', 3, '', 0],
        [wsi, 'SCE', '06:00', '2026-12-09T06:00:00Z', 41, '', 0],
        [wsi, 'SCE', '06:00', '2026-12-10T06:00:00Z', null, '', 0],
        [wsi, 'SCE', '06:00', '2026-12-11T06:00:00Z', -1, '', 0],
        [wsi, 'SCE', '06:00', 'not a time', 12, '', 0],
      ]),
    );
    expect(parsed).toEqual({ [wsi]: [{ depthCm: 40, at: '2026-12-08T06:00:00.000Z' }, { depthCm: 41, at: '2026-12-09T06:00:00.000Z' }] });
    expect(parseChmiDaily(file([[wsi, 'SCE', '06:00', '2026-12-08T06:00:00Z', 0, '', 0]]))).toEqual({ [wsi]: [{ depthCm: 0, at: '2026-12-08T06:00:00.000Z' }] });
  });

  it('says when an answer isn’t a daily file', () => {
    expect(parseChmiDaily([{ latitude: 50 }])).toBeNull();
    expect(parseChmiDaily({ data: {} })).toBeNull();
  });

  it('asks for this month’s file, and on days 1–3 last month’s too, in its month’s folder', () => {
    const base = 'https://opendata.chmi.cz/meteorology/climate/recent/data/daily';
    expect(chmiUrls(wsi, Date.parse('2026-12-11T10:00:00Z'))).toEqual([`${base}/dly-${wsi}-202612.json`]);
    expect(chmiUrls(wsi, Date.parse('2026-12-03T22:00:00Z'))).toEqual([`${base}/dly-${wsi}-202612.json`, `${base}/11/dly-${wsi}-202611.json`]);
    expect(chmiUrls(wsi, Date.parse('2027-01-01T04:00:00Z'))).toEqual([`${base}/dly-${wsi}-202701.json`, `${base}/12/dly-${wsi}-202612.json`]);
    expect(chmiUrls(wsi, Date.parse('2026-12-04T00:00:00Z'))).toHaveLength(1);
  });
});

describe('GeoSphere current values', () => {
  const answer = (value: number | null) => ({
    type: 'FeatureCollection',
    timestamps: ['2026-12-11T08:40+00:00'],
    features: [{ type: 'Feature', properties: { station: '11250', parameters: { SCHNEE: { name: 'Schneehöhe', unit: 'cm', data: [value] } } } }],
  });

  it('reads SCHNEE at the first timestamp; null is no reading', () => {
    expect(parseGeosphere(answer(37))).toEqual({ '11250': [{ depthCm: 37, at: '2026-12-11T08:40:00.000Z' }] });
    expect(parseGeosphere(answer(null))).toEqual({});
    expect(parseGeosphere({ features: [] })).toBeNull();
  });

  it('asks for every station in one request', () => {
    expect(geosphereUrl(['11250', '11138'])).toBe('https://dataset.api.hub.geosphere.at/v1/station/current/tawes-v1-10min?parameters=SCHNEE&station_ids=11250,11138');
  });
});

describe('which reading is used', () => {
  const now = Date.parse('2026-12-11T10:00:00Z');
  const m = (depthCm: number, at: string) => ({ depthCm, at });

  it('the latest one up to 3 days old; an older or a future one is left out, never shown as current', () => {
    expect(latestUsable([m(40, '2026-12-09T06:00:00.000Z'), m(42, '2026-12-11T06:00:00.000Z')], now)).toEqual(m(42, '2026-12-11T06:00:00.000Z'));
    expect(latestUsable([m(40, '2026-12-08T10:00:00.000Z')], now)).toEqual(m(40, '2026-12-08T10:00:00.000Z')); // exactly 3 days
    expect(latestUsable([m(40, '2026-12-08T06:00:00.000Z')], now)).toBeNull();
    expect(latestUsable([m(40, '2026-12-11T10:10:00.000Z')], now)).toBeNull();
    expect(latestUsable(undefined, now)).toBeNull();
  });

  it('per catalogue entry, by spot and height, an anchor over a check', () => {
    const picks = pickReadings(
      [
        { ...entry({ spotId: 'x', height: 'top', role: 'check', source: 'synop', stationId: '1', name: 'Ridge' }) },
        { ...entry({ spotId: 'x', height: 'top', role: 'anchor', source: 'chmi', stationId: '2', name: 'Hut', elevM: 1300 }) },
        { ...entry({ spotId: 'x', height: 'base', role: 'anchor', source: 'chmi', stationId: '3' }) },
        { ...entry({ spotId: 'y', height: 'base', role: 'check', source: 'geosphere', stationId: '4', name: 'Valley', elevM: 900 }) },
      ],
      { synop: { '1': [m(80, '2026-12-11T06:00:00.000Z')] }, chmi: { '2': [m(41, '2026-12-09T06:00:00.000Z')], '3': [m(9, '2026-12-01T06:00:00.000Z')] }, geosphere: { '4': [m(12, '2026-12-11T09:50:00.000Z')] } },
      now,
    );
    expect(picks).toEqual({
      x: { top: { source: 'chmi', stationId: '2', name: 'Hut', elevM: 1300, depthCm: 41, at: '2026-12-09T06:00:00.000Z', role: 'anchor' } },
      y: { base: { source: 'geosphere', stationId: '4', name: 'Valley', elevM: 900, depthCm: 12, at: '2026-12-11T09:50:00.000Z', role: 'check' } },
    });
  });

  it('keeps a view to the spots it names', () => {
    const note = { source: 'synop', stationId: '1', name: 'A', elevM: 1, depthCm: 1, at: '2026-12-11T06:00:00.000Z', role: 'check', anchored: false } as const;
    expect(notesFor({ a: { top: note }, b: { base: note } }, ['a', 'c'])).toEqual({ a: { top: note } });
    expect(notesFor(undefined, ['a'])).toEqual({});
  });
});

describe('measuredWords', () => {
  const note = (over: Partial<StationNote> = {}): StationNote => ({
    source: 'synop',
    stationId: '11643',
    name: 'Pec pod Sněžkou',
    elevM: 816,
    depthCm: 14,
    at: '2026-12-09T06:00:00.000Z',
    role: 'anchor',
    anchored: true,
    ...over,
  });

  it('names the depth, the station, its height, the day in Warsaw and the source', () => {
    expect(measuredWords(note())).toBe('measured 14 cm · Pec pod Sněžkou 816 m · Wed 9 Dec (SYNOP)');
    expect(measuredWords(note({ source: 'chmi', role: 'check', anchored: false }))).toBe('measured 14 cm · Pec pod Sněžkou 816 m · Wed 9 Dec (ČHMÚ) · check only');
    expect(measuredWords(note({ source: 'geosphere', anchored: false, far: true }))).toBe('measured 14 cm · Pec pod Sněžkou 816 m · Wed 9 Dec (GeoSphere) · far from our model');
  });

  it('says the day in Warsaw: 23:30 UTC on Tue 8 Dec is already Wednesday', () => {
    expect(readingDay('2026-12-08T23:30:00.000Z')).toBe('Wed 9 Dec');
  });
});
