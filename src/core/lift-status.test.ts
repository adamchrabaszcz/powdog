import { describe, expect, it } from 'vitest';
import cgDetails from './fixtures/liftradar-czarna-gora-2026-12-14.details.json' with { type: 'json' };
import cgResort from './fixtures/liftradar-czarna-gora-2026-12-14.json' with { type: 'json' };
import index from './fixtures/liftradar-index-2026-12-14.json' with { type: 'json' };
import smrDetails from './fixtures/liftradar-szczyrk-2026-12-14.details.json' with { type: 'json' };
import szDetails from './fixtures/liftradar-szrenica-2026-12-14.details.json' with { type: 'json' };
import {
  type LiftStatus,
  countsWords,
  currentStatuses,
  liftStatus,
  liftradarDetailsUrl,
  liftradarIndexUrl,
  liftradarResortUrl,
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

// What's open at a resort (#252, ADR 0018): LiftRadar's files of Sun 14 Dec 2026, about 13:41 local.

const entries = parseIndex(index)!;
const noFallback = { statusFrom: null, liftsUpdatedAt: null };
const status = (ref: string, details: unknown, topLifts?: string[]) => liftStatus(entries[ref]!, parseDetails(details)!, noFallback, topLifts)!;
const cg = () => liftStatus(entries['pl/czarna-gora']!, parseDetails(cgDetails)!, parseResort(cgResort)!)!;
const sz = () => status('pl/szklarska-poreba-szrenica', szDetails);
const smr = () => status('pl/szczyrk-mountain-resort', smrDetails);

describe('LiftRadar’s files', () => {
  it('reads the index by "<country>/<id>", with the status, counts and km', () => {
    expect(entries['pl/czarna-gora']).toEqual({ status: 'open', lifts: { open: 4, total: 9 }, routes: { open: 3, total: 17, openKm: 2.1, totalKm: 12 } });
    expect(entries['pl/szklarska-poreba-szrenica']!.routes).toEqual({ open: 1, total: 5, openKm: null, totalKm: 11 });
    expect(entries['cz/ramzova']!.status).toBe('closed');
    expect(entries['at/gschwandtkopflifte']).toEqual({ status: 'no_report', lifts: null, routes: null });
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

  it('asks for the index, a resort’s file and its details', () => {
    expect(liftradarIndexUrl()).toBe('https://liftradar.eu/json/index.json');
    expect(liftradarResortUrl('pl/czarna-gora')).toBe('https://liftradar.eu/json/pl/czarna-gora.json');
    expect(liftradarDetailsUrl('pl/czarna-gora')).toBe('https://liftradar.eu/json/pl/czarna-gora.details.json');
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
      ['ŚNIEŻYNKA', false],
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
  it('finds the top lifts within 100 m of the highest lift’s top, or as the spot names them', () => {
    const lifts = parseDetails(cgDetails)!.lifts;
    expect([...topLiftNames(lifts, undefined)]).toEqual(['Luxtorpeda', 'Żmija', 'Proca']);
    expect([...topLiftNames(lifts, undefined, withOverrides({ openStatus: { topLiftWithinM: 50 } }))]).toEqual(['Luxtorpeda']);
    expect([...topLiftNames(lifts, ['Proca'])]).toEqual(['Proca']);
  });

  it('knows no top lift without heights or names (Szczyrk), and names them when the spot does', () => {
    expect(topKnown(smr())).toBe(false);
    expect(untracked(smr())).toBe(false);
    const named = status('pl/szczyrk-mountain-resort', smrDetails, ['COS Jaworzyna - Skrzyczne', 'COS DOLINY - Skrzyczne']);
    expect(named.lifts.list.filter((l) => l.top).map((l) => [l.name, l.open])).toEqual([
      ['COS Jaworzyna - Skrzyczne', true],
      ['COS DOLINY - Skrzyczne', false],
    ]);
    expect(topLiftRunning(named)).toBe(true);
    // Named lifts, but the lifts have no heights: no route is high, so only a closed route that isn't easy counts.
    expect(named.routes.list.every((r) => r.high === undefined)).toBe(true);
    expect(untracked(named)).toBe(true);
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
    expect(statusLine('Skrzyczne', smr())).toBe('Skrzyczne: open · Lifts 6/9 · routes 8/21 · 13 of 32 km · no top lifts known · LiftRadar, no report time, Mon 14 Dec');
  });
});
