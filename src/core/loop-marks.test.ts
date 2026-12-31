import { describe, expect, it } from 'vitest';
import { DEFAULT_MARK_LIMITS, LOOP_MARK_MAX, LOOP_PROBLEMS, loopGone, markLimit, parseMark, parseReportDone, parseUndo, problemLabel, shapeCounts } from './loop-marks.ts';
import type { ToursNames } from './tours-names.ts';

// Marks on tours loops (#365, ADR 0026): made-up spots and loops, checked strictly.

const SPOTS = [{ id: 'example-peak', lat: 50.08, lon: 17.23 }];
const NOW = Date.parse('2026-12-31T12:00:00Z');
const LINE = [[17.23, 50.08], [17.235, 50.075]];
/** The live build's loops: Example Peak N in both modes, and one with the longest name allowed. */
const live = (mode: 'split' | 'lift', name: string) => ({ mode, name, side: 'N' as const, line: LINE as [number, number][] });
const NAMES: ToursNames = { version: 2, spots: { 'example-peak': [live('split', 'Example Peak N'), live('lift', 'Example Peak N'), live('split', 'ł'.repeat(200))] } };
const ridden = { spot: 'example-peak', mode: 'split', loop: 'Example Peak N', kind: 'ridden', line: LINE };
const problem = { spot: 'example-peak', mode: 'lift', loop: 'Example Peak N', kind: 'problem', reason: 'no-way-through', line: LINE };

const error = (body: unknown) => {
  const r = parseMark(body, SPOTS, NAMES, NOW);
  return 'error' in r ? r.error : null;
};

describe('parseMark', () => {
  it('takes a ridden mark, with or without a month', () => {
    expect(parseMark(ridden, SPOTS, NAMES, NOW)).toEqual({ ok: { ...ridden, reason: null, note: null, month: null } });
    expect(parseMark({ ...ridden, month: '2026-12' }, SPOTS, NAMES, NOW)).toMatchObject({ ok: { month: '2026-12' } });
    expect(parseMark({ ...ridden, month: null }, SPOTS, NAMES, NOW)).toMatchObject({ ok: { month: null } });
  });

  it('takes a problem with a reason from the fixed list and an optional note, its lines kept, its ends trimmed', () => {
    expect(parseMark(problem, SPOTS, NAMES, NOW)).toEqual({ ok: { ...problem, note: null, month: null } });
    for (const { id } of LOOP_PROBLEMS) expect(parseMark({ ...problem, reason: id }, SPOTS, NAMES, NOW)).toMatchObject({ ok: { reason: id } });
    expect(parseMark({ ...problem, note: '  Fence <here>\r\nat 1200 m  ' }, SPOTS, NAMES, NOW)).toMatchObject({ ok: { note: 'Fence <here>\nat 1200 m' } });
    expect(parseMark({ ...problem, note: '   ' }, SPOTS, NAMES, NOW)).toMatchObject({ ok: { note: null } });
    expect(parseMark({ ...problem, note: 'é'.repeat(300) }, SPOTS, NAMES, NOW)).toMatchObject({ ok: { note: 'é'.repeat(300) } });
  });

  it('refuses a body that isn’t one, an unknown kind or field, naming the field', () => {
    expect(error('nope')).toMatch(/^send /);
    expect(error([ridden])).toMatch(/^send /);
    expect(error({ ...ridden, kind: 'liked' })).toBe('kind: one of ridden, problem');
    expect(error({ ...ridden, user: 'someone' })).toBe('unknown field: send only spot, mode, loop, kind, month, line');
    // each kind's own fields only
    expect(error({ ...ridden, reason: 'other' })).toMatch(/^unknown field/);
    expect(error({ ...problem, month: '2026-12' })).toMatch(/^unknown field/);
  });

  it('refuses a spot outside the catalogue, a mode or a loop name that isn’t one, never repeating the value', () => {
    expect(error({ ...ridden, spot: 'nowhere<script>' })).toBe('spot: a catalogue spot’s id');
    expect(error({ ...ridden, spot: 'toString' })).toBe('spot: a catalogue spot’s id');
    expect(error({ ...ridden, mode: 'walk' })).toBe('mode: one of split, lift');
    for (const loop of ['', 'x'.repeat(LOOP_MARK_MAX.loop + 1), 'two\nlines', 7]) expect(error({ ...ridden, loop }), String(loop)).toBe('loop: the loop’s name, 1 to 200 characters on one line');
    expect(parseMark({ ...ridden, loop: 'ł'.repeat(200) }, SPOTS, NAMES, NOW)).toHaveProperty('ok');
  });

  it('refuses a loop the live build hasn’t got, by spot, mode and name, and every loop without names', () => {
    const noSuch = 'loop: no such loop in the spot’s live build';
    expect(error({ ...ridden, loop: 'Example Peak S' })).toBe(noSuch);
    expect(error({ ...ridden, loop: 'example peak n' })).toBe(noSuch);
    expect(error({ ...problem, mode: 'lift', loop: 'ł'.repeat(200) })).toBe(noSuch);
    expect(parseMark(ridden, [...SPOTS, { id: 'other-spot', lat: 50.08, lon: 17.23 }], NAMES, NOW)).toHaveProperty('ok');
    expect(parseMark({ ...ridden, spot: 'other-spot' }, [...SPOTS, { id: 'other-spot', lat: 50.08, lon: 17.23 }], NAMES, NOW)).toEqual({ error: noSuch });
    expect(parseMark(ridden, SPOTS, null, NOW)).toEqual({ error: noSuch });
  });

  it('refuses a reason off the list and a note too long or not text', () => {
    expect(error({ ...problem, reason: 'boring' })).toMatch(/^reason: one of no-way-through, /);
    expect(error({ ...problem, reason: undefined })).toMatch(/^reason: /);
    expect(error({ ...problem, note: 'x'.repeat(301) })).toBe('note: up to 300 characters');
    expect(error({ ...problem, note: 5 })).toBe('note: up to 300 characters');
  });

  it('refuses a month that isn’t YYYY-MM or is in the future (UTC)', () => {
    for (const month of ['2027-01', '2026-13', '2026-1', 'Dec 2026', 202612]) expect(error({ ...ridden, month }), String(month)).toBe('month: YYYY-MM, not in the future');
    expect(parseMark({ ...ridden, month: '2026-12' }, SPOTS, NAMES, Date.parse('2026-12-01T00:00:00Z'))).toHaveProperty('ok');
  });

  it('checks the line: 2 to 400 points [lon, lat] to 5 decimals, each within 15 km of the spot', () => {
    const lineError = 'line: 2 to 400 points [lon, lat] to 5 decimals, within 15 km of the spot';
    for (const line of [undefined, 'x', [[17.23, 50.08]], [[17.23, 50.08], [17.23]], [[17.23, 50.08], [17.23, 50.08, 1200]], [[17.23, 50.08], ['17.2', 50.1]], [[17.23, 50.08], [NaN, 50.1]]])
      expect(error({ ...ridden, line }), JSON.stringify(line)).toBe(lineError);
    // more decimals than the file's
    expect(error({ ...ridden, line: [[17.23, 50.08], [17.230001, 50.08]] })).toBe(lineError);
    // 401 points, and 400
    const many = (n: number) => Array.from({ length: n }, (_, k) => [Math.round((17.23 + k * 0.00001) * 1e5) / 1e5, 50.08]);
    expect(error({ ...ridden, line: many(401) })).toBe(lineError);
    expect(parseMark({ ...ridden, line: many(400) }, SPOTS, NAMES, NOW)).toHaveProperty('ok');
    // about 14 km east is in, about 16 km is out (1° of longitude at 50.08° is about 71.5 km)
    expect(parseMark({ ...ridden, line: [[17.23, 50.08], [17.425, 50.08]] }, SPOTS, NAMES, NOW)).toHaveProperty('ok');
    expect(error({ ...ridden, line: [[17.23, 50.08], [17.455, 50.08]] })).toBe(lineError);
    expect(error({ ...ridden, line: [[17.23, 50.08], [17.23, 50.23]] })).toBe(lineError);
  });
});

describe('parseUndo', () => {
  it('takes the loop and the kind only', () => {
    expect(parseUndo({ spot: 'example-peak', mode: 'split', loop: 'Example Peak N', kind: 'problem' }, SPOTS)).toEqual({ ok: { spot: 'example-peak', mode: 'split', loop: 'Example Peak N', kind: 'problem' } });
    expect(parseUndo({ spot: 'example-peak', mode: 'split', loop: 'Example Peak N', kind: 'ridden', line: LINE }, SPOTS)).toEqual({ error: 'unknown field: send only spot, mode, loop, kind' });
    expect(parseUndo({ spot: 'example-peak', mode: 'split', loop: 'Example Peak N' }, SPOTS)).toEqual({ error: 'kind: one of ridden, problem' });
    expect(parseUndo({ spot: 'elsewhere', mode: 'split', loop: 'Example Peak N', kind: 'ridden' }, SPOTS)).toEqual({ error: 'spot: a catalogue spot’s id' });
    expect(parseUndo(null, SPOTS)).toHaveProperty('error');
  });
});

describe('parseReportDone', () => {
  it('takes {id} only', () => {
    expect(parseReportDone({ id: 'abc' })).toEqual({ id: 'abc' });
    for (const body of [null, {}, { id: '' }, { id: 5 }, { id: 'abc', done: true }, ['abc'], { id: 'x'.repeat(65) }]) expect(parseReportDone(body), JSON.stringify(body)).toBeNull();
  });
});

describe('markLimit', () => {
  it('is 30 a user and 300 in all a day, the user’s own first', () => {
    expect(DEFAULT_MARK_LIMITS).toEqual({ perUserPerDay: 30, perDay: 300 });
    expect(markLimit({ mine: 29, all: 299 })).toBeNull();
    expect(markLimit({ mine: 30, all: 300 })).toBe('user');
    expect(markLimit({ mine: 0, all: 300 })).toBe('day');
    expect(markLimit({ mine: 2, all: 2 }, { perUserPerDay: 2, perDay: 5 })).toBe('user');
  });
});

describe('shapeCounts', () => {
  it('nests the counts by mode then loop name: ridden, and problems by reason', () => {
    const counts = shapeCounts([
      { mode: 'split', loop: 'Example Peak N', kind: 'ridden', reason: null, n: 3 },
      { mode: 'split', loop: 'Example Peak N', kind: 'problem', reason: 'dangerous', n: 2 },
      { mode: 'split', loop: 'Example Peak N', kind: 'problem', reason: 'other', n: 1 },
      { mode: 'lift', loop: 'Example Peak N', kind: 'problem', reason: 'way-up', n: 1 },
      // a reason no longer on the list is left out
      { mode: 'lift', loop: 'Example Peak N', kind: 'problem', reason: 'old-reason', n: 4 },
    ]);
    expect(JSON.parse(JSON.stringify(counts))).toEqual({
      split: { 'Example Peak N': { ridden: 3, problems: { dangerous: 2, other: 1 } } },
      lift: { 'Example Peak N': { ridden: 0, problems: { 'way-up': 1 } } },
    });
  });

  it('keeps a loop called like an object’s own key as a plain name', () => {
    const counts = shapeCounts([{ mode: 'split', loop: '__proto__', kind: 'ridden', reason: null, n: 1 }]);
    expect(Object.keys(counts.split!)).toEqual(['__proto__']);
    expect(JSON.stringify(counts)).toBe('{"split":{"__proto__":{"ridden":1,"problems":{}}}}');
    expect(({} as Record<string, unknown>).ridden).toBeUndefined();
  });
});

describe('problemLabel and loopGone', () => {
  it('says a reason in words', () => {
    expect(problemLabel('ride-out')).toBe('ride-out doesn’t work');
  });

  it('tells a loop gone from the live build by its mode and name, and says nothing without names', () => {
    const names = { version: 2, spots: { 'example-peak': [{ mode: 'split' as const, name: 'Example Peak N', side: 'N' as const, line: [[17.23, 50.08], [17.235, 50.075]] as [number, number][] }] } };
    expect(loopGone(names, { spot: 'example-peak', mode: 'split', loop: 'Example Peak N' })).toBe(false);
    expect(loopGone(names, { spot: 'example-peak', mode: 'lift', loop: 'Example Peak N' })).toBe(true);
    expect(loopGone(names, { spot: 'example-peak', mode: 'split', loop: 'Example Peak S' })).toBe(true);
    expect(loopGone(names, { spot: 'other-spot', mode: 'split', loop: 'Example Peak N' })).toBe(true);
    expect(loopGone(null, { spot: 'example-peak', mode: 'split', loop: 'Example Peak N' })).toBeNull();
  });
});
