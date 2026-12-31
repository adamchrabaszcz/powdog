import { describe, expect, it } from 'vitest';
import catalogueJson from '../../config/spots.json' with { type: 'json' };
import stationsJson from '../../config/stations.json' with { type: 'json' };
import type { StationCatalogue } from '../core/stations.ts';
import lrCzarnaGora from '../core/fixtures/liftradar-czarna-gora-2026-12-14.details.json' with { type: 'json' };
import lrCzarnaGoraResort from '../core/fixtures/liftradar-czarna-gora-2026-12-14.json' with { type: 'json' };
import lrIndex from '../core/fixtures/liftradar-index-2026-12-14.json' with { type: 'json' };
import lrSzrenica from '../core/fixtures/liftradar-szrenica-2026-12-14.details.json' with { type: 'json' };
import fixture from '../core/fixtures/open-meteo-forecast-past.json' with { type: 'json' };
import { checkRun } from '../core/run-check.ts';
import type { Catalogue } from '../core/spots.ts';
import { type ToursBuilds, splitTours } from '../core/tours-builds.ts';
import toursBuilds from '../../config/tours-builds.json' with { type: 'json' };
import { fakeD1, fakeKV } from '../worker/fake-cloudflare.ts';
import { type Env, worker } from '../worker/index.ts';
import { SIGNATURE_HEADER, TIMESTAMP_HEADER } from '../worker/ingest.ts';
import { verifySignature } from '../worker/sign.ts';
import { LIFTRADAR_USER_AGENT, OPEN_METEO_RETRY_MS, OPEN_METEO_TRIES, collect, readLiftStatus, readStations, retrying, send } from './collect.ts';

// The collector (#76) on a real response recorded on 2026-11-28 (Praděd and Kasprowy Wierch), with a fake
// fetch: no network. The last test sends the run to the real Worker code.

const { spots } = catalogueJson as Catalogue;
const two = spots.filter((s) => s.id === 'praded' || s.id === 'kasprowy-wierch');
const NOW = new Date('2026-11-28T11:00:00Z');
const KEY = 'test-ingest-key';

/** Retries without waiting or logging (#118). */
const NO_WAIT = { wait: async () => {}, log: () => {} };

const answering = (status: number, body: unknown) =>
  (async () => new Response(JSON.stringify(body), { status, statusText: status === 200 ? 'OK' : 'Bad Gateway' })) as unknown as typeof fetch;

const unpack = async (gz: string) => {
  const stream = new Blob([Uint8Array.from(atob(gz), (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
};

describe('collect', () => {
  it('builds a whole shared run: every mode and day, a gzip history row per spot, no personal data', async () => {
    const run = await collect(answering(200, fixture), NOW, two);
    expect(checkRun(JSON.parse(JSON.stringify(run)))).toEqual({ run: JSON.parse(JSON.stringify(run)) });
    expect(run.runAt).toBe('2026-11-28T11:00:00.000Z');
    expect(Object.keys(run.ranking)).toEqual(['lift', 'splitboard', 'dog', 'piste']);
    expect(run.history.map((r) => r.spotId).sort()).toEqual(['kasprowy-wierch', 'praded']);
    const row = await unpack(run.history[0]!.gz);
    expect(row).toMatchObject({ v: 1, from: '2026-11-28T00:00Z', hours: 72 });
    // Every model asked for (#104), whatever the recorded response has.
    expect(Object.keys(row.values)).toEqual(['ecmwf_ifs', 'gfs_seamless', 'icon_d2', 'icon_eu', 'dmi_harmonie_arome_europe', 'knmi_harmonie_arome_europe']);
    // New snow per spot and forecast day, for the snowfall heads-up (#84).
    expect(Object.keys(run.snow!).sort()).toEqual(['kasprowy-wierch', 'praded']);
    expect(Object.keys(run.snow!.praded!)).toEqual(['2026-11-28', '2026-11-29', '2026-11-30']);
    // Shared: nobody's drive limit is in it.
    expect(JSON.stringify(run.ranking)).not.toMatch(/drive/);
    // Each spot's day as numbers, for the phone page's icons (#176): every scored day, and through the run check.
    expect(Object.keys(run.facts!).sort()).toEqual(['kasprowy-wierch', 'praded']);
    expect(Object.keys(run.facts!.praded!)).toEqual(Object.keys(run.ranking.lift));
    const first = run.facts!.praded![Object.keys(run.ranking.lift)[0]!]!;
    expect(first).toMatchObject({ cloudPct: expect.any(Number), windKmh: expect.any(Number) });
    // The snow of each side the spot is ridden on (#177 review); each score names its side.
    expect(Object.keys(first.snow)).toEqual(two.find((s) => s.id === 'praded')!.exposure);
    expect(Object.values(first.snow)[0]).toMatchObject({ freshCm: expect.any(Number), surface: expect.any(String), newSnowOnCrust: expect.any(Boolean) });
    expect(run.ranking.lift[Object.keys(run.ranking.lift)[0]!]!.every((s) => typeof s.side === 'string')).toBe(true);
    expect(JSON.stringify(run.facts)).not.toMatch(/drive|home/);
  });

  it('reads the avalanche bulletins: a level into scoring and the run, a missing feed a problem line (#185)', async () => {
    // Praděd's Czech feed has a bulletin for Sat 28 Nov (considerable); the Polish Tatras' has none.
    const bulletin = {
      bulletins: [{ regions: [{ regionID: 'CZ-06' }], validTime: { startTime: '2026-11-28T07:00:00+01:00', endTime: '2026-11-29T07:00:00+01:00' }, dangerRatings: [{ mainValue: 'considerable', validTimePeriod: 'all_day' }] }],
    };
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url);
      if (url.includes('open-meteo')) return new Response(JSON.stringify(fixture));
      if (url.endsWith('2026-11-28-CZ.json')) return new Response(JSON.stringify(bulletin));
      return new Response('', { status: 404, statusText: 'Not Found' });
    }) as unknown as typeof fetch;
    const run = await collect(fetchFn, NOW, two, NO_WAIT);
    // Today's and tomorrow's file of each feed.
    expect(urls.filter((u) => u.includes('avalanche.report')).sort()).toEqual([
      'https://static.avalanche.report/eaws_bulletins/2026-11-28/2026-11-28-CZ.json',
      'https://static.avalanche.report/eaws_bulletins/2026-11-28/2026-11-28-PL-12.json',
      'https://static.avalanche.report/eaws_bulletins/2026-11-29/2026-11-29-CZ.json',
      'https://static.avalanche.report/eaws_bulletins/2026-11-29/2026-11-29-PL-12.json',
    ]);
    expect(run.avalanche).toEqual({ praded: { '2026-11-28': { level: 3, from: '2026-11-28T07:00:00+01:00', until: '2026-11-29T07:00:00+01:00', problems: [] } } });
    expect(Object.values(run.ranking.lift).flat().filter((s) => s.spotId === 'praded' && s.date === '2026-11-28').map((s) => s.avalancheLevel)).toEqual([3]);
    // Today's missing feed is a problem line; tomorrow's, often not out yet, isn't.
    expect(run.problems).toContain('avalanche bulletin PL-12 for 2026-11-28: HTTP 404');
    expect(run.problems.join(' ')).not.toContain('2026-11-29');
    expect(checkRun(JSON.parse(JSON.stringify(run)))).toEqual({ run: JSON.parse(JSON.stringify(run)) });
  });

  describe('plan ahead, the ensemble once a day (#144)', () => {
    // An ensemble answer for the two spots: 15 days from the run's day, 51 runs; every run snows 1 mm an
    // hour at −6 °C (1.25 cm) on Fri 4 and Sat 5 Dec, days 7 and 8 from the 10:00 run on 28 Nov.
    const ten = new Date('2026-11-28T10:07:00Z');
    const hours = Array.from({ length: 15 * 24 }, (_, i) => new Date(Date.UTC(2026, 10, 28, i)).toISOString().slice(0, 16));
    const snowy = (t: string) => t >= '2026-12-03T23:00' && t < '2026-12-05T23:00';
    const member = (v: 'precipitation' | 'temperature_2m') => hours.map((t) => (v === 'temperature_2m' ? -6 : snowy(t) ? 1 : 0));
    const hourly = Object.fromEntries([
      ['time', hours],
      ...(['precipitation', 'temperature_2m'] as const).flatMap((v) => [
        [v, member(v)],
        ...Array.from({ length: 50 }, (_, m) => [`${v}_member${String(m + 1).padStart(2, '0')}`, member(v)]),
      ]),
    ]);
    const ensemble = two.map((s) => ({ latitude: s.lat, longitude: s.lon, elevation: s.topElevationM, hourly }));
    const routed = (ensembleStatus = 200) => {
      const urls: string[] = [];
      const fetchFn = (async (url: string) => {
        urls.push(url);
        if (!url.includes('ensemble-api')) return new Response(JSON.stringify(fixture));
        return new Response(JSON.stringify(ensembleStatus === 200 ? ensemble : {}), { status: ensembleStatus, statusText: ensembleStatus === 200 ? 'OK' : 'Bad Gateway' });
      }) as unknown as typeof fetch;
      return { fetchFn, urls };
    };

    it('reads it at the 10:00 UTC run, and the run carries the windows and when', async () => {
      const { fetchFn, urls } = routed();
      const run = await collect(fetchFn, ten, two);
      expect(urls.filter((u) => u.includes('models=ecmwf_ifs025'))).toHaveLength(1);
      expect(run.planAhead?.at).toBe('2026-11-28T10:07:00.000Z');
      expect(run.planAhead?.windows).toEqual([
        { range: 'Jeseníky', spotId: 'praded', from: '2026-12-04', until: '2026-12-05', chancePct: 100, lo: 60, hi: 60, runs: 51 },
        { range: 'Tatry', spotId: 'kasprowy-wierch', from: '2026-12-04', until: '2026-12-05', chancePct: 100, lo: 60, hi: 60, runs: 51 },
      ]);
      // Every spot's days too, for the phone page's strip (#178): 30 cm each snowy day, from day 4.
      expect(run.planAhead?.days?.praded?.['2026-12-04']).toEqual({ cm: 30, hi: 30, chancePct: 100 });
      expect(run.planAhead?.days?.praded?.['2026-12-03']).toEqual({ cm: 0, hi: 0, chancePct: 0 });
      expect(Object.keys(run.planAhead!.days!.praded!)[0]).toBe('2026-12-01'); // day 4 from Sat 28 Nov
      // And each run's cm on those days, for the storms (#196).
      expect(run.planAhead?.runs?.praded?.['2026-12-04']).toEqual(Array<number>(51).fill(30));
      expect(Object.keys(run.planAhead!.runs!.praded!)).toEqual(Object.keys(run.planAhead!.days!.praded!));
      expect(checkRun(JSON.parse(JSON.stringify(run)))).toEqual({ run: JSON.parse(JSON.stringify(run)) });
    });

    it('doesn’t at the other runs', async () => {
      for (const at of ['2026-11-28T04:07:00Z', '2026-11-28T16:07:00Z', '2026-11-28T22:07:00Z']) {
        const { fetchFn, urls } = routed();
        const run = await collect(fetchFn, new Date(at), two);
        expect(urls.some((u) => u.includes('models=ecmwf_ifs025')), at).toBe(false);
        expect(run.planAhead, at).toBeUndefined();
      }
    });

    it('does at any hour when a run started by hand asks for it (#180)', async () => {
      const { fetchFn, urls } = routed();
      const run = await collect(fetchFn, new Date('2026-11-28T22:07:00Z'), two, {}, { ensemble: true });
      expect(urls.filter((u) => u.includes('models=ecmwf_ifs025'))).toHaveLength(1);
      expect(run.planAhead?.at).toBe('2026-11-28T22:07:00.000Z');
      expect(Object.keys(run.planAhead!.days!.praded!).length).toBeGreaterThan(0);
    });

    it('keeps the windows it can make and names a spot without ensemble data (#145 review)', async () => {
      const { hourly: _gone, ...noHours } = ensemble[1]!;
      const partial = (async (url: string) =>
        new Response(JSON.stringify(url.includes('ensemble-api') ? [ensemble[0], noHours] : fixture))) as unknown as typeof fetch;
      const run = await collect(partial, ten, two);
      expect(run.planAhead?.windows.map((w) => w.spotId)).toEqual(['praded']);
      expect(run.problems.some((p) => p.includes('kasprowy-wierch'))).toBe(true);
    });

    it('goes on without it when it fails, and says so', async () => {
      const run = await collect(routed(400).fetchFn, ten, two, NO_WAIT);
      expect(run.planAhead).toBeUndefined();
      expect(run.ranking.lift).toBeDefined();
      expect(run.problems).toContain('Open-Meteo ensemble request (plan ahead) failed: HTTP 400 Bad Gateway');
    });
  });

  describe('the short-range ensembles, every run (#102)', () => {
    // Answers for each model: its runs from 00:00 UTC on the run's day, snowing 0.5 mm an hour at −6 °C throughout.
    const answer = (runs: number, days: number, at: typeof two) => {
      const hours = Array.from({ length: days * 24 }, (_, i) => new Date(Date.UTC(2026, 10, 28, i)).toISOString().slice(0, 16));
      const col = (v: string) => hours.map(() => (v === 'temperature_2m' ? -6 : 0.5));
      const hourly = Object.fromEntries([
        ['time', hours],
        ...['precipitation', 'temperature_2m'].flatMap((v) => [
          [v, col(v)],
          ...Array.from({ length: runs - 1 }, (_, m) => [`${v}_member${String(m + 1).padStart(2, '0')}`, col(v)]),
        ]),
      ]);
      return at.map((s) => ({ latitude: s.lat, longitude: s.lon, elevation: s.topElevationM, hourly }));
    };
    const praded = two.filter((s) => s.id === 'praded');
    const routed = (d2Status = 200) => {
      const urls: string[] = [];
      const fetchFn = (async (url: string) => {
        urls.push(url);
        if (url.includes('models=icon_d2_eps')) return new Response(JSON.stringify(d2Status === 200 ? answer(20, 2, praded) : {}), { status: d2Status, statusText: d2Status === 200 ? 'OK' : 'Bad Gateway' });
        if (url.includes('models=icon_eu_eps')) return new Response(JSON.stringify(answer(40, 4, two)));
        if (url.includes('avalanche.report')) return new Response('', { status: 404 });
        return new Response(JSON.stringify(fixture));
      }) as unknown as typeof fetch;
      return { fetchFn, urls };
    };

    it('asks ICON-D2-EPS for the spots in its area and ICON-EU-EPS for all, and the run carries days 1–3', async () => {
      const { fetchFn, urls } = routed();
      const run = await collect(fetchFn, NOW, two);
      const d2 = new URL(urls.find((u) => u.includes('models=icon_d2_eps'))!);
      expect(d2.searchParams.get('latitude')).toBe(String(praded[0]!.lat)); // Kasprowy is outside its area
      expect(urls.filter((u) => u.includes('models=icon_eu_eps'))).toHaveLength(1);
      // Praděd pools 60 runs today and tomorrow, then ICON-EU-EPS's 40 alone; Kasprowy has its 40 throughout.
      // Today from 11:00 UTC to midnight: 13 hours, 8 cm in every run, under the day's 10 cm.
      expect(run.shortRange?.days.praded?.['2026-11-28']).toEqual({ hi: 8, chancePct: 0, runs: 60 });
      expect(run.shortRange?.days.praded?.['2026-11-29']).toMatchObject({ runs: 60, chancePct: 100 });
      expect(run.shortRange?.days.praded?.['2026-11-30']).toMatchObject({ runs: 40 });
      expect(run.shortRange?.days['kasprowy-wierch']?.['2026-11-28']).toMatchObject({ runs: 40 });
      expect(run.shortRange?.twoDays.praded?.['2026-11-28']).toEqual({ chancePct: 100, runs: 60 });
      expect(checkRun(JSON.parse(JSON.stringify(run)))).toEqual({ run: JSON.parse(JSON.stringify(run)) });
    });

    it('goes on with the other one when a request fails, and says so', async () => {
      const run = await collect(routed(502).fetchFn, NOW, two, NO_WAIT);
      expect(run.problems).toContain('Open-Meteo ensemble request (ICON-D2-EPS) failed: HTTP 502 Bad Gateway');
      expect(run.shortRange?.days.praded?.['2026-11-28']).toMatchObject({ runs: 40 });
      expect(run.ranking.lift).toBeDefined();
    });
  });

  describe('the snow stations, every run (#234)', () => {
    const { stations } = stationsJson as StationCatalogue;
    const synopLine = (wmo: string, cm: string) => `${wmo},2026,11,28,06,00,AAXX 28061 ${wmo} 46/// /3108 11045 21058 333 11021 4${cm} 555 1/004==`;
    const chmiFile = { data: { type: 'DataCollection', data: { header: 'STATION,ELEMENT,VTYPE,DT,VAL,FLAG,QUALITY', values: [['0-203-0-11733', 'SCE', '06:00', '2026-11-27T06:00:00Z', 6, '', 0]] } } };
    const routed = (answer: (url: string) => Response | undefined) => {
      const urls: string[] = [];
      let inFlight = 0;
      let mostAtOnce = 0;
      const fetchFn = (async (url: string) => {
        urls.push(url);
        if (url.includes('ogimet')) {
          mostAtOnce = Math.max(mostAtOnce, ++inFlight);
          await new Promise((r) => setTimeout(r, 1));
          inFlight--;
        }
        return answer(url) ?? (url.includes('open-meteo') ? new Response(JSON.stringify(fixture)) : new Response('', { status: 404 }));
      }) as unknown as typeof fetch;
      return { fetchFn, urls, mostAtOnce: () => mostAtOnce };
    };

    it('asks OGIMET once per block, one after the other; ČHMÚ per station, last month’s too on days 1–3; GeoSphere once', async () => {
      // The whole catalogue, as if every station stood for the recorded response's Praděd.
      const all = { stations: stations.map((s) => ({ ...s, spotId: 'praded' })) };
      const { fetchFn, urls, mostAtOnce } = routed(() => undefined);
      await collect(fetchFn, new Date('2026-12-01T10:07:00Z'), two, NO_WAIT, all);
      expect(urls.filter((u) => u.includes('ogimet')).sort()).toEqual([
        'https://www.ogimet.com/cgi-bin/getsynop?block=11&begin=202611270600&end=202612011007',
        'https://www.ogimet.com/cgi-bin/getsynop?block=12&begin=202611270600&end=202612011007',
      ]);
      expect(mostAtOnce()).toBe(1);
      const chmi = urls.filter((u) => u.includes('opendata.chmi.cz'));
      const wsis = new Set(stations.filter((s) => s.source === 'chmi').map((s) => s.stationId));
      expect(chmi).toHaveLength(wsis.size * 2);
      expect(chmi).toContain('https://opendata.chmi.cz/meteorology/climate/recent/data/daily/dly-0-203-0-11640-202612.json');
      expect(chmi).toContain('https://opendata.chmi.cz/meteorology/climate/recent/data/daily/11/dly-0-203-0-11640-202611.json');
      expect(urls.filter((u) => u.includes('geosphere'))).toEqual(['https://dataset.api.hub.geosphere.at/v1/station/current/tawes-v1-10min?parameters=SCHNEE&station_ids=11250']);
      // Later in the month, this month's file only.
      const later = routed(() => undefined);
      await collect(later.fetchFn, NOW, two, NO_WAIT, all);
      expect(later.urls.filter((u) => u.includes('opendata.chmi.cz'))).toHaveLength(wsis.size);
    });

    it('reads only the stations of the spots it scores, from config/stations.json unless told', async () => {
      const { fetchFn, urls } = routed(() => undefined);
      await collect(fetchFn, NOW, two, NO_WAIT);
      // Praděd's two and Kasprowy's checks: both SYNOP blocks, one ČHMÚ station, no GeoSphere.
      expect(urls.filter((u) => u.includes('ogimet'))).toHaveLength(2);
      expect(urls.filter((u) => u.includes('opendata.chmi.cz'))).toEqual(['https://opendata.chmi.cz/meteorology/climate/recent/data/daily/dly-0-203-0-11733-202611.json']);
      expect(urls.some((u) => u.includes('geosphere'))).toBe(false);
    });

    it('anchors with what it read, and a source that fails is a problem line: the run still completes', async () => {
      const { fetchFn } = routed((url) => {
        if (url.includes('block=11')) return new Response(`${synopLine('11735', '1020')}\n${synopLine('11643', '1999')}\n`);
        if (url.includes('block=12')) return new Response('', { status: 503, statusText: 'Service Unavailable' });
        if (url.includes('dly-0-203-0-11733')) return new Response(JSON.stringify(chmiFile));
        return undefined;
      });
      const run = await collect(fetchFn, NOW, two, NO_WAIT);
      expect(run.problems).toContain('snow stations, SYNOP block 12 (OGIMET): HTTP 503');
      expect(run.ranking.lift).toBeDefined();
      expect(run.stations).toEqual({
        praded: {
          top: { source: 'synop', stationId: '11735', name: 'Praděd', elevM: 1490, depthCm: 20, at: '2026-11-28T06:00:00.000Z', role: 'anchor', anchored: true },
          base: { source: 'chmi', stationId: '0-203-0-11733', name: 'Karlova Studánka', elevM: 795, depthCm: 6, at: '2026-11-27T06:00:00.000Z', role: 'anchor', anchored: true },
        },
      });
      // Scored on the reading run forward, the station named.
      const praded = run.ranking.splitboard['2026-11-29']!.find((s) => s.spotId === 'praded')!;
      expect(praded.reasons.join(' · ')).toMatch(/snow \d+ cm at the top \(run forward from Praděd’s \d+ cm, 1490 m, Sat 28 Nov, SYNOP\)/);
      expect(checkRun(JSON.parse(JSON.stringify(run)))).toEqual({ run: JSON.parse(JSON.stringify(run)) });
    });

    it('on days 1–3, takes this month’s missing ČHMÚ file as not out yet, and uses last month’s reading', async () => {
      // 2 Dec: ČHMÚ is about 2 days behind, so December's file isn't there yet; November's has Monday's reading.
      const day2 = new Date('2026-12-02T10:07:00Z');
      const november = { data: { data: { values: [['0-203-0-11733', 'SCE', '06:00', '2026-11-30T06:00:00Z', 8, '', 0]] } } };
      const answer = (lastMonth: number) =>
        routed((url) => {
          if (url.endsWith('/dly-0-203-0-11733-202612.json')) return new Response('', { status: 404, statusText: 'Not Found' });
          if (url.endsWith('/11/dly-0-203-0-11733-202611.json')) return lastMonth === 200 ? new Response(JSON.stringify(november)) : new Response('', { status: lastMonth });
          return undefined;
        });
      const karlova = stations.filter((s) => s.stationId === '0-203-0-11733');
      const read = await readStations(answer(200).fetchFn, NO_WAIT, karlova, day2);
      expect(read.problems).toEqual([]);
      expect(read.picks.praded?.base).toMatchObject({ name: 'Karlova Studánka', depthCm: 8, at: '2026-11-30T06:00:00.000Z', role: 'anchor' });
      // Through a whole run: no problem line for December's file.
      const run = await collect(answer(200).fetchFn, day2, two, NO_WAIT);
      expect(run.problems.filter((p) => p.includes('ČHMÚ'))).toEqual([]);
      // Last month's file missing is still a problem, as is any other answer for this month's.
      expect((await readStations(answer(404).fetchFn, NO_WAIT, karlova, day2)).problems).toEqual(['snow station Karlova Studánka (ČHMÚ): HTTP 404']);
      const broken = routed((url) => (url.includes('202612') ? new Response('', { status: 500 }) : undefined));
      expect((await readStations(broken.fetchFn, NO_WAIT, karlova, day2)).problems).toContain('snow station Karlova Studánka (ČHMÚ): HTTP 500');
      // Later in the month, this month's file missing is a problem.
      expect((await readStations(answer(200).fetchFn, NO_WAIT, karlova, new Date('2026-12-11T10:07:00Z'))).problems).toEqual(['snow station Karlova Studánka (ČHMÚ): HTTP 404']);
    });

    it('goes on model-only when every source fails, never with a stale reading', async () => {
      const down = routed((url) => (url.includes('open-meteo') ? undefined : new Response('', { status: 502, statusText: 'Bad Gateway' })));
      const run = await collect(down.fetchFn, NOW, two, NO_WAIT);
      expect(run.stations).toBeUndefined();
      expect(run.problems).toEqual(expect.arrayContaining(['snow stations, SYNOP block 11 (OGIMET): HTTP 502', 'snow station Karlova Studánka (ČHMÚ): HTTP 502']));
      expect(run.ranking.lift).toEqual((await collect(routed(() => undefined).fetchFn, NOW, two, NO_WAIT)).ranking.lift);
    });
  });

  describe('what’s open, from LiftRadar, every run (#252)', () => {
    const json = (body: unknown) => new Response(JSON.stringify(body));
    const missing = () => new Response('<html>404</html>', { status: 404, statusText: 'Not Found', headers: { 'content-type': 'text/html' } });
    const resortFile = (id: string) => ({ id, status_from: null, lifts_updated_at: null });
    const three = spots.filter((s) => ['szrenica', 'czarna-gora', 'skrzyczne'].includes(s.id));
    const routed = (answer: (url: string) => Response | undefined) => {
      const calls: { url: string; agent: string | null }[] = [];
      const fetchFn = (async (url: string, init?: RequestInit) => {
        calls.push({ url, agent: new Headers(init?.headers).get('user-agent') });
        return answer(url) ?? (url.includes('open-meteo') ? json(fixture) : missing());
      }) as unknown as typeof fetch;
      return { fetchFn, calls };
    };
    const liftradar = (url: string) => {
      if (url.endsWith('/json/index.json')) return json(lrIndex);
      if (url.endsWith('/pl/czarna-gora.details.json')) return json(lrCzarnaGora);
      if (url.endsWith('/pl/czarna-gora.json')) return json(lrCzarnaGoraResort);
      if (url.endsWith('/pl/szklarska-poreba-szrenica.details.json')) return json(lrSzrenica);
      if (url.endsWith('/pl/szklarska-poreba-szrenica.json')) return json(resortFile('szklarska-poreba-szrenica'));
      if (url.endsWith('/pl/szczyrk-mountain-resort.json')) return json(resortFile('szczyrk-mountain-resort'));
      return undefined; // Szczyrk's details: 404
    };

    it('reads the index and each resort’s two files, as powdog; a missing file is a problem line, the others fine', async () => {
      const { fetchFn, calls } = routed(liftradar);
      const read = await readLiftStatus(retrying(fetchFn, { ...NO_WAIT, label: 'LiftRadar' }), three);
      expect(calls).toHaveLength(7); // the index, then 2 per resort
      expect(new Set(calls.map((c) => c.agent))).toEqual(new Set([LIFTRADAR_USER_AGENT]));
      expect(LIFTRADAR_USER_AGENT).toBe('powdog (+https://github.com/adamchrabaszcz/powdog)');
      expect(Object.keys(read.table).sort()).toEqual(['czarna-gora', 'szrenica']);
      expect(read.table['czarna-gora']).toMatchObject({ reportAt: '2026-12-14T07:12:00.000Z', lifts: { open: 4, total: 9 } });
      expect(read.problems).toEqual(['LiftRadar Skrzyczne details: HTTP 404']);
    });

    it('names a resort missing from the index, skips one with no report, and asks nothing more for either', async () => {
      const gone = { ...lrIndex, resorts: lrIndex.resorts.filter((r) => r.id !== 'czarna-gora').map((r) => (r.id === 'szczyrk-mountain-resort' ? { ...r, status: 'no_report', lifts: null, slopes: null } : r)) };
      const { fetchFn, calls } = routed((url) => (url.endsWith('/json/index.json') ? json(gone) : liftradar(url)));
      const read = await readLiftStatus(fetchFn, three);
      expect(read.problems).toEqual(['LiftRadar Czarna Góra (pl/czarna-gora): not in the index']);
      expect(Object.keys(read.table)).toEqual(['szrenica']);
      expect(calls).toHaveLength(3);
    });

    it('asks nothing without a mapped resort', async () => {
      const { fetchFn, calls } = routed(liftradar);
      expect(await readLiftStatus(fetchFn, spots.filter((s) => !s.liftradar))).toEqual({ table: {}, problems: [] });
      expect(calls).toHaveLength(0);
    });

    it('with LiftRadar down, the run is still whole and sent, with one problem line and no status', async () => {
      const down = routed((url) => (url.includes('liftradar') ? new Response('', { status: 503, statusText: 'Service Unavailable' }) : undefined));
      const run = await collect(down.fetchFn, NOW, two, NO_WAIT);
      expect(down.calls.filter((c) => c.url.includes('liftradar'))).toHaveLength(OPEN_METEO_TRIES); // the index, tried again, then nothing else
      expect(run.problems).toContain('LiftRadar index: HTTP 503');
      expect(run.liftStatus).toBeUndefined();
      expect(checkRun(JSON.parse(JSON.stringify(run)))).toEqual({ run: JSON.parse(JSON.stringify(run)) });
      expect(run.ranking).toEqual((await collect(routed(() => undefined).fetchFn, NOW, two, NO_WAIT)).ranking);
    });

    it('scores with what it read and carries it in the run: Kasprowy closed', async () => {
      const kasprowy = { id: 'kasprowy-wierch', country: 'pl', fetched_at: '2026-11-28T09:40:00+01:00', updated_at: null, lifts: [{ name: 'Kolej linowa', status: 'closed', map_top_m: 1959 }], slopes: [] };
      const { fetchFn } = routed((url) => {
        if (url.endsWith('/json/index.json')) return json(lrIndex);
        if (url.endsWith('/pl/kasprowy-wierch.details.json')) return json(kasprowy);
        if (url.endsWith('/pl/kasprowy-wierch.json')) return json(resortFile('kasprowy-wierch'));
        return undefined;
      });
      const run = await collect(fetchFn, NOW, two, NO_WAIT);
      expect(run.liftStatus).toEqual({
        'kasprowy-wierch': {
          at: '2026-11-28T08:40:00.000Z',
          reportAt: null,
          status: 'closed',
          lifts: { open: 0, total: 3, list: [{ name: 'Kolej linowa', open: false, top: true }] },
          routes: { open: 0, total: 3, openKm: 0, totalKm: 7, list: [] },
        },
      });
      const lift = run.ranking.lift['2026-11-28']!.find((s) => s.spotId === 'kasprowy-wierch')!;
      expect(lift).toMatchObject({ excluded: true, reasons: expect.arrayContaining(['no lift to the top running']) });
      expect(run.ranking.piste['2026-11-28']!.find((s) => s.spotId === 'kasprowy-wierch')!.reasons[0]).toBe('resort closed');
      expect(checkRun(JSON.parse(JSON.stringify(run)))).toEqual({ run: JSON.parse(JSON.stringify(run)) });
    });
  });

  it('scores the spots by their modelled loops, given or from config/tours-builds.json (#340)', async () => {
    const loops = [{ steepestDeg: 24, aspects: ['N' as const], dogBan: true, startM: 900, topM: 1450 }];
    const toured = await collect(answering(200, fixture), NOW, two, {}, { tours: { praded: loops } });
    const none = await collect(answering(200, fixture), NOW, two, {}, { tours: {} });
    expect(toured.ranking.dog).not.toEqual(none.ranking.dog);
    expect(toured.ranking.lift).toEqual(none.ranking.lift);
    // the bundled manifest's summaries by default, whichever builds carry one yet
    const bundled = await collect(answering(200, fixture), NOW, two);
    expect(bundled.ranking).toEqual((await collect(answering(200, fixture), NOW, two, {}, { tours: splitTours(toursBuilds as ToursBuilds) })).ranking);
  });

  it('asks for one forecast day more than it scores: Open-Meteo’s days are UTC, the evening run needs the third local day', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(fixture));
    }) as unknown as typeof fetch;
    await collect(fetchFn, new Date('2026-11-28T22:17:00Z'), two);
    expect(new URL(urls[0]!).searchParams.get('forecast_days')).toBe('4');
  });

  it('scores from tomorrow in a run at or after 16:00 local, keeping today’s snow (#198)', async () => {
    const evening = await collect(answering(200, fixture), new Date('2026-11-28T16:07:00Z'), two);
    expect(Object.keys(evening.ranking.lift)).toEqual(['2026-11-29', '2026-11-30']);
    // Today's snow stays on the Snow strip: it is tomorrow's base.
    expect(Object.keys(evening.snow!.praded!)).toEqual(['2026-11-28', '2026-11-29', '2026-11-30']);
    const morning = await collect(answering(200, fixture), new Date('2026-11-28T10:07:00Z'), two);
    expect(Object.keys(morning.ranking.lift)).toEqual(['2026-11-28', '2026-11-29', '2026-11-30']);
  });

  it('adds KNMI’s snow depth from its own request, and goes on without it when that fails (#119)', async () => {
    // KNMI's answer: the fixture's hours, 30 cm throughout; one model, so its key has no suffix.
    const knmi = fixture.map(({ hourly, hourly_units: _units, ...loc }) => ({ ...loc, hourly: { time: hourly.time, snow_depth: hourly.time.map(() => 0.3) } }));
    const routed = (depthStatus: number) =>
      (async (url: string) =>
        url.includes('knmi_harmonie_arome_europe')
          ? new Response(JSON.stringify(depthStatus === 200 ? knmi : {}), { status: depthStatus, statusText: depthStatus === 200 ? 'OK' : 'Bad Gateway' })
          : new Response(JSON.stringify(fixture))) as unknown as typeof fetch;

    const run = await collect(routed(200), NOW, two);
    const row = await unpack(run.history[0]!.gz);
    expect(row.values.knmi_harmonie_arome_europe.snow_depth.every((x: number) => x === 0.3)).toBe(true);

    const without = await collect(routed(502), NOW, two, NO_WAIT);
    expect(without.ranking.lift).toBeDefined();
    expect(JSON.stringify(without.problems)).toContain('Open-Meteo snow depth request (KNMI) failed: HTTP 502 Bad Gateway');
  });

  it('throws, sending nothing, when the forecast can’t be fetched or no spot has data', async () => {
    await expect(collect(answering(502, {}), NOW, two, NO_WAIT)).rejects.toThrow('Open-Meteo: HTTP 502 Bad Gateway');
    await expect(collect(answering(200, { error: true, reason: 'quota' }), NOW, two)).rejects.toThrow('no spot has data');
  });

  it('gets through a connection that fails once, as at 10:07 and 16:07 UTC on 2 Dec (#118)', async () => {
    let calls = 0;
    const flaky = (async (url: string) => {
      // The avalanche feeds (#185) and the short-range ensembles (#102): not this test's.
      if (!url.includes('api.open-meteo.com/v1/forecast')) return new Response('', { status: 404 });
      calls++;
      if (calls === 1) throw new TypeError('fetch failed', { cause: new Error('Connect Timeout Error') });
      return new Response(JSON.stringify(fixture));
    }) as unknown as typeof fetch;
    const run = await collect(flaky, NOW, two, NO_WAIT);
    expect(run.ranking.lift).toBeDefined();
    expect(calls).toBe(4); // the forecast twice, then KNMI's depth once, the base points' temperature once (#236)
  });
});

describe('retrying (#118)', () => {
  const answers = (...steps: (number | Error)[]) => {
    const calls: number[] = [];
    const fetchFn = (async () => {
      const step = steps[calls.length] ?? 200;
      calls.push(calls.length + 1);
      if (step instanceof Error) throw step;
      return new Response('{}', { status: step, statusText: step === 200 ? 'OK' : 'Server Error' });
    }) as unknown as typeof fetch;
    return { fetchFn, calls };
  };
  const run = (fetchFn: typeof fetch) => {
    const waits: number[] = [];
    const lines: string[] = [];
    const f = retrying(fetchFn, { wait: async (ms) => void waits.push(ms), log: (l) => void lines.push(l) });
    return { f, waits, lines };
  };

  it.each([
    ['a failed connection', [new TypeError('fetch failed')]],
    ['a 503', [503]],
    ['a 429', [429]],
    ['two failures in a row', [new TypeError('fetch failed'), 502]],
  ] as const)('tries again after %s, 30 s apart, and logs each failed try', async (_label, failures) => {
    const { fetchFn, calls } = answers(...failures);
    const { f, waits, lines } = run(fetchFn);
    expect((await f('https://api.open-meteo.com/v1/forecast')).status).toBe(200);
    expect(calls.length).toBe(failures.length + 1);
    expect(waits).toEqual(failures.map(() => OPEN_METEO_RETRY_MS));
    expect(lines).toHaveLength(failures.length);
    expect(lines[0]).toMatch(new RegExp(`^Open-Meteo: .*, try 1 of ${OPEN_METEO_TRIES}; again in 30 s$`));
  });

  it('gives up after the last try: its answer as it is, or its error thrown', async () => {
    const bad = run(answers(502, 502, 502, 200).fetchFn);
    expect((await bad.f('x')).status).toBe(502);
    expect(bad.waits).toHaveLength(OPEN_METEO_TRIES - 1);
    const down = new TypeError('fetch failed');
    await expect(run(answers(down, down, down).fetchFn).f('x')).rejects.toBe(down);
  });

  it('doesn’t try again on a 4xx other than 429: a bad request won’t get better', async () => {
    const { fetchFn, calls } = answers(400);
    const { f, waits } = run(fetchFn);
    expect((await f('x')).status).toBe(400);
    expect(calls).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  it('names the cause of a failed connection in the log', async () => {
    const { f, lines } = run(answers(new TypeError('fetch failed', { cause: new Error('Connect Timeout Error') })).fetchFn);
    await f('x');
    expect(lines[0]).toBe('Open-Meteo: fetch failed: Connect Timeout Error, try 1 of 3; again in 30 s');
  });

  it('names whose request it is: the avalanche bulletins aren’t Open-Meteo (#188 review)', async () => {
    const lines: string[] = [];
    const f = retrying(answers(503).fetchFn, { wait: async () => {}, log: (l) => lines.push(l), label: 'avalanche bulletin' });
    await f('x');
    expect(lines[0]).toBe('avalanche bulletin: HTTP 503 Server Error, try 1 of 3; again in 30 s');
  });
});

describe('send', () => {
  it('signs the exact body it sends, at the time it sends it', async () => {
    const run = await collect(answering(200, fixture), NOW, two);
    let sent: Request | undefined;
    const fetchFn = (async (url: string, init: RequestInit) => {
      sent = new Request(url, init);
      return new Response('{"result":"stored"}');
    }) as unknown as typeof fetch;
    expect(await send(fetchFn, 'https://powdog.example/api/ingest', KEY, run, NOW)).toEqual({ ok: true, status: 200, text: '{"result":"stored"}' });
    const ts = sent!.headers.get(TIMESTAMP_HEADER)!;
    expect(ts).toBe(String(NOW.getTime() / 1000));
    expect(await verifySignature(KEY, ts, await sent!.text(), sent!.headers.get(SIGNATURE_HEADER)!)).toBe(true);
  });

  it('is stored by the Worker, end to end, and a second send changes nothing', async () => {
    const run = await collect(answering(200, fixture), NOW, two);
    const { d1, sqlite } = fakeD1();
    const env: Env = { POWDOG: fakeKV(), DB: d1, ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com', ACCESS_AUD: 'test-aud', INGEST_KEY: KEY };
    const w = worker({ now: () => NOW.getTime() + 60_000, keys: () => async () => null });
    // The Worker gets what fetch would send, with its Content-Length.
    const toWorker = (async (url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      headers.set('content-length', String(new TextEncoder().encode(init.body as string).byteLength));
      return w.fetch(new Request(url, { ...init, headers }), env);
    }) as unknown as typeof fetch;
    expect(await send(toWorker, 'https://powdog.example/api/ingest', KEY, run, NOW)).toMatchObject({ ok: true, text: '{"result":"stored"}' });
    expect(await send(toWorker, 'https://powdog.example/api/ingest', KEY, run, NOW)).toMatchObject({ ok: true, text: '{"result":"not-newer"}' });
    expect((sqlite.prepare('SELECT COUNT(*) AS n FROM forecast_history').get() as { n: number }).n).toBe(2);
    // A wrong key fails the send, which fails the workflow run.
    expect(await send(toWorker, 'https://powdog.example/api/ingest', 'wrong', run, NOW)).toMatchObject({ ok: false, status: 401 });
  });
});
