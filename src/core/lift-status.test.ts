import { describe, expect, it } from 'vitest';
import catalogueJson from '../../config/spots.json' with { type: 'json' };
import cgDetails from './fixtures/liftradar-czarna-gora-2026-12-14.details.json' with { type: 'json' };
import cgResort from './fixtures/liftradar-czarna-gora-2026-12-14.json' with { type: 'json' };
import index from './fixtures/liftradar-index-2026-12-14.json' with { type: 'json' };
import smrDetails from './fixtures/liftradar-szczyrk-2026-12-14.details.json' with { type: 'json' };
import szDetails from './fixtures/liftradar-szrenica-2026-12-14.details.json' with { type: 'json' };
import {
  type LiftStatus,
  countsWords,
  creditHost,
  creditsOf,
  currentStatuses,
  liftStatus,
  liftradarDetailsUrl,
  liftradarIndexUrl,
  liftradarMapUrl,
  liftradarPageUrl,
  liftradarResortUrl,
  liftsRunning,
  parseDetails,
  parseIndex,
  parseResort,
  reportWords,
  statusLine,
  statusOfWords,
  statusOn,
  topKnown,
  topLiftNames,
  topLiftRunning,
  untracked,
} from './lift-status.ts';
import { withOverrides } from './scoring/index.ts';
import type { Catalogue } from './spots.ts';

// What's open at a resort (#252, ADR 0018): LiftRadar's files of Sun 14 Dec 2026, about 13:41 local.

const catalogue = catalogueJson as Catalogue;
const entries = parseIndex(index)!;
const noFallback = { statusFrom: null, liftsUpdatedAt: null };
const status = (ref: string, details: unknown, topLifts?: string[]) => liftStatus(entries[ref]!, parseDetails(details)!, noFallback, topLifts)!;
const cg = () => liftStatus(entries['pl/czarna-gora']!, parseDetails(cgDetails)!, parseResort(cgResort)!)!;
const sz = () => status('pl/szklarska-poreba-szrenica', szDetails);
const skrzyczneTop = catalogue.spots.find((s) => s.id === 'skrzyczne')!.topLifts;
const smr = (details: unknown = smrDetails) => status('pl/szczyrk-mountain-resort', details, skrzyczneTop);
// No heights and no names, as at Špindlerův Mlýn or Ramzová: Czarna Góra's details without the map's heights.
const noHeights = { ...cgDetails, lifts: cgDetails.lifts.map((l) => ({ ...l, top_m: null, map_top_m: null })) };
const unknownTop = () => status('pl/czarna-gora', noHeights);

describe('LiftRadar’s files', () => {
  it('reads the index by "<country>/<id>", with the status, counts and km', () => {
    expect(entries['pl/czarna-gora']).toEqual({
      status: 'open',
      lifts: { open: 4, total: 9 },
      routes: { open: 3, total: 17, openKm: 2.1, totalKm: 12 },
      credits: ['https://czarnagora.pl/'],
    });
    expect(entries['pl/szklarska-poreba-szrenica']!.routes).toEqual({ open: 1, total: 5, openKm: null, totalKm: 11 });
    expect(entries['cz/ramzova']!.status).toBe('closed');
    expect(entries['at/gschwandtkopflifte']).toEqual({ status: 'no_report', lifts: null, routes: null, credits: [] });
    expect(Object.keys(entries)).toHaveLength(15);
    expect(parseIndex({ resorts: 'nope' })).toBeNull();
    expect(parseIndex('<html>404</html>')).toBeNull();
  });

  it('reads a details file: each lift and route by name (as given, Ż and all), open or not, the map’s top height', () => {
    const d = parseDetails(cgDetails)!;
    expect(d.updatedAt).toBe('2026-12-14T07:12:00.000Z');
    expect(d.fetchedAt).toBe('2026-12-14T12:41:27.707Z');
    expect(d.lifts[1]).toEqual({ name: 'Żmija', open: false, topM: 1078 });
    expect(d.routes[0]).toEqual({ name: 'Trasa A', open: false, topM: null, difficulty: 'difficult' });
    expect(parseDetails(szDetails)!.updatedAt).toBeNull();
    expect(parseDetails({ id: 'x' })).toBeNull();
  });

  it('reads a resort’s file: when its values are from, and its report time', () => {
    expect(parseResort(cgResort)).toEqual({ statusFrom: null, liftsUpdatedAt: '2026-12-14T07:12:00.000Z' });
    expect(parseResort({ id: 'x', status_from: '2026-12-13T09:40:00+01:00' })).toEqual({ statusFrom: '2026-12-13T08:40:00.000Z', liftsUpdatedAt: null });
    expect(parseResort([])).toBeNull();
  });

  it('keeps the sources its licence asks to credit: attribution required or not given, never false, web links only', () => {
    expect(entries['at/kitzsteinhorn']!.credits).toEqual(['https://www.kitzsteinhorn.at/', 'https://www.intermaps.com/', 'https://www.openstreetmap.org/copyright']);
    expect(
      creditsOf({
        conditions: [
          { url: 'https://a.example.com/', attribution_required: false },
          { url: 'javascript:alert(1)', attribution_required: true },
          { url: 'https://b.example.com/', attribution_required: true },
          { url: 'https://b.example.com/' },
        ],
      }),
    ).toEqual(['https://b.example.com/']);
    expect(creditsOf(null)).toEqual([]);
    expect(creditHost('https://www.intermaps.com/')).toBe('intermaps.com');
    expect(creditHost('not a url')).toBe('not a url');
    expect(status('at/kitzsteinhorn', cgDetails).credits).toEqual(entries['at/kitzsteinhorn']!.credits);
  });

  it('asks for the index, a resort’s file and its details', () => {
    expect(liftradarIndexUrl()).toBe('https://liftradar.eu/json/index.json');
    expect(liftradarResortUrl('pl/czarna-gora')).toBe('https://liftradar.eu/json/pl/czarna-gora.json');
    expect(liftradarDetailsUrl('pl/czarna-gora')).toBe('https://liftradar.eu/json/pl/czarna-gora.details.json');
  });

  it('links a resort’s page and its map for people, by the same id (#407)', () => {
    expect(liftradarPageUrl('pl/czarna-gora')).toBe('https://liftradar.eu/resort/pl/czarna-gora');
    expect(liftradarMapUrl('pl/czarna-gora')).toBe('https://liftradar.eu/map?r=pl/czarna-gora');
  });
});

describe('a resort’s status', () => {
  it('Czarna Góra: counts from the index, lifts and routes by name, the resort’s own report time', () => {
    const s = cg();
    expect(s).toMatchObject({ at: '2026-12-14T07:12:00.000Z', reportAt: '2026-12-14T07:12:00.000Z', status: 'open', lifts: { open: 4, total: 9 }, routes: { open: 3, total: 17, openKm: 2.1, totalKm: 12 } });
    expect(s.lifts.list.filter((l) => l.top).map((l) => l.name)).toEqual(['Luxtorpeda', 'Żmija', 'Proca']);
    // Its routes have no heights: none is marked high or low.
    expect(s.routes.list[0]).toEqual({ name: 'Trasa A', open: false, difficulty: 'difficult' });
    expect(countsWords(s)).toBe('Lifts 4/9 · routes 3/17');
    expect(reportWords(s)).toBe('LiftRadar 08:12');
  });

  it('Szrenica: no report time, so the time LiftRadar fetched it; its top lifts and high routes by height', () => {
    const s = sz();
    expect(s.at).toBe('2026-12-14T12:41:27.707Z');
    expect(s.reportAt).toBeNull();
    expect(reportWords(s)).toBe('LiftRadar, no report time');
    expect(s.lifts.list.filter((l) => l.top).map((l) => l.name)).toEqual(['Szrenica II', 'Karkonosz Express', 'Ściana', 'Świąteczny Kamień', 'Hala Szrenicka I', 'Hala Szrenicka II']);
    expect(s.routes.list.map((r) => [r.name, r.high])).toEqual([
      ['FIS', true],
      ['LOLOBRYGIDA', true],
      ['ŚNIEŻYNKA', true],
      ['PUCHATEK', false],
      ['HALA SZRENICKA', undefined],
    ]);
  });

  it('takes the older time when LiftRadar’s latest read failed (status_from), never the fetch time', () => {
    const s = liftStatus(entries['pl/czarna-gora']!, parseDetails(cgDetails)!, { statusFrom: '2026-12-12T08:20:00.000Z', liftsUpdatedAt: null })!;
    expect(s.at).toBe('2026-12-12T08:20:00.000Z');
  });

  it('falls back to the resort file’s report time when the details have none', () => {
    const s = liftStatus(entries['pl/szklarska-poreba-szrenica']!, parseDetails(szDetails)!, { statusFrom: null, liftsUpdatedAt: '2026-12-14T07:40:00.000Z' })!;
    expect([s.at, s.reportAt]).toEqual(['2026-12-14T07:40:00.000Z', '2026-12-14T07:40:00.000Z']);
  });

  it('has none for a resort with no report', () => {
    expect(liftStatus(entries['at/gschwandtkopflifte']!, parseDetails(cgDetails)!, noFallback)).toBeNull();
  });
});

describe('top lifts and untracked', () => {
  it('finds the top lifts within 150 m of the highest lift’s top, or as the spot names them', () => {
    const lifts = parseDetails(cgDetails)!.lifts;
    expect([...topLiftNames(lifts, undefined)]).toEqual(['Luxtorpeda', 'Żmija', 'Proca']);
    expect([...topLiftNames(lifts, undefined, withOverrides({ openStatus: { topLiftWithinM: 50 } }))]).toEqual(['Luxtorpeda']);
    expect([...topLiftNames(lifts, ['Proca'])]).toEqual(['Proca']);
  });

  it('Pec pod Sněžkou: Zahrádky Express and Javor, 120 m under Hnědý vrch, reach its high terrain too', () => {
    // Pec's lifts on 14 Dec (LiftRadar, the map's top heights): with Hnědý vrch closed, Zahrádky Express still runs to the top.
    const pec = [
      { name: 'Hnědý vrch', open: false, topM: 1210 },
      { name: 'Mulda', open: false, topM: 1094 },
      { name: 'Zahrádky Express', open: true, topM: 1089 },
      { name: 'Javor 2', open: true, topM: 1084 },
      { name: 'Smrk', open: true, topM: 1034 },
      { name: 'Slovan', open: false, topM: 879 },
    ];
    expect([...topLiftNames(pec, undefined)]).toEqual(['Hnědý vrch', 'Mulda', 'Zahrádky Express', 'Javor 2']);
  });

  it('knows no top lift without heights or names: no gate, no untracked', () => {
    expect(topKnown(unknownTop())).toBe(false);
    expect(topLiftRunning(unknownTop())).toBe(false);
    expect(untracked(unknownTop())).toBe(false);
    expect(liftsRunning(unknownTop())).toBe(true);
  });

  it('Skrzyczne: the lifts have no heights, so the spot names its top lifts, and the gate follows them', () => {
    expect(topKnown(status('pl/szczyrk-mountain-resort', smrDetails))).toBe(false); // without the names
    expect(smr().lifts.list.filter((l) => l.top).map((l) => [l.name, l.open])).toEqual([
      ['Hala Skrzyczeńska - Małe Skrzyczne', true],
      ['COS Jaworzyna - Skrzyczne', true],
      ['COS DOLINY - Skrzyczne', false],
    ]);
    expect(topLiftRunning(smr())).toBe(true);
    // No route is high without lift heights, so a closed route that isn't easy counts.
    expect(smr().routes.list.every((r) => r.high === undefined)).toBe(true);
    expect(untracked(smr())).toBe(true);

    // The gondola still runs, the three to the top don't: no lift to the top.
    const top = new Set(skrzyczneTop);
    const shut = { ...smrDetails, lifts: smrDetails.lifts.map((l) => (top.has(l.name) ? { ...l, status: 'closed' } : l)) };
    expect(liftsRunning(smr(shut))).toBe(true);
    expect(topLiftRunning(smr(shut))).toBe(false);
  });

  it('Czarna Góra: Luxtorpeda runs to the top, Trasa A (difficult, no height) is closed: untracked', () => {
    expect(topLiftRunning(cg())).toBe(true);
    expect(untracked(cg())).toBe(true);
  });

  it('Szrenica: Szrenica II runs to the top, FIS (top 1302 m) is closed: untracked', () => {
    expect(topLiftRunning(sz())).toBe(true);
    expect(untracked(sz())).toBe(true);
  });

  it('isn’t untracked when the only closed routes are low, or easy without a height, or no top lift runs', () => {
    const base = sz();
    const lowOnly: LiftStatus = { ...base, routes: { ...base.routes, list: base.routes.list.map((r) => (r.high === false ? r : { ...r, open: true })) } };
    expect(untracked(lowOnly)).toBe(false);
    const easy: LiftStatus = { ...cg(), routes: { ...cg().routes, list: [{ name: 'Misiowa', open: false, difficulty: 'easy' }] } };
    expect(untracked(easy)).toBe(false);
    const stopped: LiftStatus = { ...base, lifts: { ...base.lifts, list: base.lifts.list.map((l) => ({ ...l, open: l.top ? false : l.open })) } };
    expect(untracked(stopped)).toBe(false);
    expect(untracked({ ...base, status: 'closed' })).toBe(false);
  });
});

describe('when a status applies', () => {
  const at = (iso: string): LiftStatus => ({ ...cg(), at: iso });
  const NOW = Date.parse('2026-12-14T15:07:00Z');

  it('leaves out a status over 24 h old, or from the future, and says so', () => {
    const table = { fresh: at('2026-12-14T07:12:00Z'), old: at('2026-12-13T14:00:00Z'), ahead: at('2026-12-14T16:00:00Z') };
    const { table: kept, problems } = currentStatuses(table, NOW, { old: 'Pilsko' });
    expect(Object.keys(kept)).toEqual(['fresh']);
    expect(problems).toEqual([
      'LiftRadar Pilsko: status of Sun 13 Dec, over 24 h old or ahead of the run: left out',
      'LiftRadar ahead: status of Mon 14 Dec, over 24 h old or ahead of the run: left out',
    ]);
  });

  it('applies on its own local date, carried two more days with its day, then not at all', () => {
    // 23:30 UTC on the 13th is already the 14th in Warsaw.
    const s = at('2026-12-13T23:30:00Z');
    expect(statusOn(s, '2026-12-13')).toBeNull();
    expect(statusOn(s, '2026-12-14')).toEqual({ status: s, carried: false });
    expect(statusOn(s, '2026-12-15')).toEqual({ status: s, carried: true });
    expect(statusOn(s, '2026-12-16')).toEqual({ status: s, carried: true });
    expect(statusOn(s, '2026-12-17')).toBeNull();
    expect(statusOn(undefined, '2026-12-14')).toBeNull();
    expect(statusOfWords(s)).toBe('status of Mon 14 Dec');
  });

  it('says it all in one line for the collector’s log', () => {
    expect(statusLine('Czarna Góra', cg())).toBe(
      'Czarna Góra: open · Lifts 4/9 · routes 3/17 · 2.1 of 12 km · top: Luxtorpeda open, Żmija closed, Proca closed · untracked · LiftRadar 08:12, Mon 14 Dec',
    );
    expect(statusLine('Skrzyczne', smr())).toBe(
      'Skrzyczne: open · Lifts 6/9 · routes 8/21 · 13 of 32 km · top: Hala Skrzyczeńska - Małe Skrzyczne open, COS Jaworzyna - Skrzyczne open, COS DOLINY - Skrzyczne closed · untracked · LiftRadar, no report time, Mon 14 Dec',
    );
    expect(statusLine('Czarna Góra', unknownTop())).toMatch(/ · no top lifts known · /);
  });
});
