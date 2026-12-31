import { describe, expect, it } from 'vitest';
import { LOOP_MARK_MAX, LOOP_PROBLEMS, parseMark } from '../core/loop-marks.ts';
import { MODELLED_LOOP } from './tours-layers.ts';
import { loopMarksConfig, loopMarksOf, markLine, modelledLine, problemChips } from './loop-marks-view.ts';

// The map's steps for loop marks (#365, ADR 0026), tested here, run in the browser as their own source.

const SPOT = { id: 'example-peak', lat: 50.08, lon: 17.23 };
const NOW = Date.parse('2026-12-31T12:00:00Z');

/** A made-up descent: `n` points down a slope from the spot, wobbling a few metres, [lon, lat, ele] to 5 decimals. */
const descent = (n: number) =>
  Array.from({ length: n }, (_, k) => [Math.round((SPOT.lon + k * 0.0001 + (k % 2) * 0.00001) * 1e5) / 1e5, Math.round((SPOT.lat - k * 0.00005) * 1e5) / 1e5, 1400 - k]);

describe('markLine', () => {
  it('keeps a straight descent to its two ends, [lon, lat] only', () => {
    expect(markLine([[17.2, 50.1, 1400], [17.201, 50.1, 1390], [17.202, 50.1, 1380]], 25, 400)).toEqual([[17.2, 50.1], [17.202, 50.1]]);
  });

  it('keeps a bend wider than the tolerance and drops wobbles under it', () => {
    const bend = [[17.2, 50.1], [17.201, 50.1001], [17.202, 50.1], [17.202, 50.101]];
    // the 11 m wobble at the second point goes, the 110 m turn at the third stays
    expect(markLine(bend, 25, 400)).toEqual([[17.2, 50.1], [17.202, 50.1], [17.202, 50.101]]);
  });

  it('rounds to 5 decimals, keeping its two ends even where they round to one point', () => {
    expect(markLine([[17.2000001, 50.1000004, 1400], [17.2030004, 50.1, 1390]], 25, 400)).toEqual([[17.2, 50.1], [17.203, 50.1]]);
    expect(markLine([[17.2000001, 50.1000004], [17.2000002, 50.1000001]], 25, 400)).toEqual([[17.2, 50.1], [17.2, 50.1]]);
  });

  it('widens the tolerance until at most the maximum is left, the ends kept', () => {
    const zigzag = Array.from({ length: 2000 }, (_, k) => [17.2 + k * 0.0005, 50.1 + (k % 2) * 0.001]);
    const line = markLine(zigzag, 25, 400);
    expect(line.length).toBeLessThanOrEqual(400);
    expect(line[0]).toEqual([17.2, 50.1]);
    expect(line.at(-1)).toEqual([Math.round((17.2 + 1999 * 0.0005) * 1e5) / 1e5, 50.101]);
  });

  it('gives nothing for fewer than two points', () => {
    expect(markLine([[17.2, 50.1]], 25, 400)).toEqual([]);
    expect(markLine([], 25, 400)).toEqual([]);
  });

  it('makes a line core takes as a mark’s', () => {
    const line = markLine(descent(1200), LOOP_MARK_MAX.toleranceM, LOOP_MARK_MAX.points);
    const names = { version: 2, spots: { [SPOT.id]: [{ mode: 'split' as const, name: 'Example Peak N', side: 'N' as const, line: line as [number, number][] }] } };
    expect(parseMark({ spot: SPOT.id, mode: 'split', loop: 'Example Peak N', kind: 'ridden', line }, [SPOT], names, NOW)).toMatchObject({ ok: { line } });
  });
});

describe('modelledLine', () => {
  it('is the map’s own words while nobody marked the loop ridden', () => {
    expect(modelledLine(MODELLED_LOOP, 0)).toBe('modelled from terrain, 30 m · not a ridden track');
  });

  it('says how many rode it, never as a sign of safety, once someone did', () => {
    expect(modelledLine(MODELLED_LOOP, 3)).toBe('modelled from terrain, 30 m · ✓ 3 ridden it, not a sign it’s safe today');
    expect(modelledLine(MODELLED_LOOP, 1)).not.toContain('not a ridden track');
  });
});

describe('loopMarksOf', () => {
  const marks = {
    counts: { split: { 'Example Peak N': { ridden: 2, problems: { dangerous: 1 } } }, lift: { 'Example Peak N': { ridden: 5, problems: {} } } },
    mine: [
      { mode: 'split', loop: 'Example Peak N', kind: 'ridden', reason: null, month: '2026-12' },
      { mode: 'lift', loop: 'Example Peak N', kind: 'problem', reason: 'way-up', month: null },
    ],
  };

  it('is null without the spot’s marks: signed out or failed, so no buttons', () => {
    expect(loopMarksOf(null, 'split', 'Example Peak N')).toBeNull();
  });

  it('reads one loop by its mode and name: the counts and the user’s own marks', () => {
    expect(loopMarksOf(marks, 'split', 'Example Peak N')).toEqual({ ridden: 2, problems: { dangerous: 1 }, mine: { ridden: marks.mine[0], problem: null } });
    expect(loopMarksOf(marks, 'lift', 'Example Peak N')).toEqual({ ridden: 5, problems: {}, mine: { ridden: null, problem: marks.mine[1] } });
  });

  it('gives a loop nobody marked no counts and no own marks, a name like an object’s own key too', () => {
    expect(loopMarksOf(marks, 'split', 'Another Loop')).toEqual({ ridden: 0, problems: {}, mine: { ridden: null, problem: null } });
    expect(loopMarksOf(marks, 'split', 'constructor')).toEqual({ ridden: 0, problems: {}, mine: { ridden: null, problem: null } });
  });
});

describe('problemChips', () => {
  const reasons = loopMarksConfig('example-peak').reasons;

  it('gives one chip per reason with open problems, the dangerous one first, the rest in the list’s order', () => {
    expect(problemChips({ other: 1, 'no-way-through': 2, dangerous: 1, closed: 0 }, reasons, 'dangerous')).toEqual([
      { id: 'dangerous', label: 'dangerous', n: 1, danger: true },
      { id: 'no-way-through', label: 'no way through', n: 2, danger: false },
      { id: 'other', label: 'other', n: 1, danger: false },
    ]);
    expect(problemChips({}, reasons, 'dangerous')).toEqual([]);
  });

  it('carries the fixed reasons, ids and words, from core', () => {
    expect(reasons).toEqual(LOOP_PROBLEMS.map((p) => [p.id, p.label]));
    expect(reasons.map((r) => r[1])).toEqual(['no way through', 'not where people ride', 'ride-out doesn’t work', 'way up wrong', 'closed or protected', 'dangerous', 'other']);
  });
});
