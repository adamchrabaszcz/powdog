import { describe, expect, it } from 'vitest';
import { metresBetween } from './geometry.ts';
import { cellLonLat, terrainOf } from './grid.ts';
import { finishDescent, linesTop, typicalRun } from './merge-loop.ts';
import { DEFAULT_TOURS } from './settings.ts';
import { W, lonLatAt, syntheticRaster } from './synthetic.fixture.ts';

const t = terrainOf(syntheticRaster());
const S = DEFAULT_TOURS.mainLine;
const cell = (x: number, y: number) => y * W + x;
/** A line straight down the slope at column x, from row y0 to y1. */
const down = (x: number, y0: number, y1: number, runs: number) => ({ cells: Array.from({ length: y1 - y0 + 1 }, (_, k) => cell(x, y0 + k)), runs });
/** A run through the corners given, a cell at a time, straight or diagonal. */
function run(...corners: [number, number][]) {
  let [x, y] = corners[0]!;
  const cells = [cell(x, y)];
  for (const [tx, ty] of corners.slice(1))
    while (x !== tx || y !== ty) {
      x += Math.sign(tx - x);
      y += Math.sign(ty - y);
      cells.push(cell(x, y));
    }
  const path = Int32Array.from(cells);
  return { path, start: path[0]!, end: path.at(-1)! };
}
const longest = (line: [number, number][]) => Math.max(...line.slice(1).map((p, i) => metresBetween(line[i]!, p)));
const line = (path: Int32Array) => Array.from(path, (c) => cellLonLat(t, c));

describe('linesTop (#393)', () => {
  it('is the centre of the lines’ cells in the highest band they reach, weighted by runs: nearer the busier line', () => {
    const top = linesTop(t, [down(30, 10, 70, 40), down(50, 10, 70, 10)], S.bandM)!;
    expect(metresBetween(top.at, lonLatAt(30, 10))).toBeLessThan(metresBetween(top.at, lonLatAt(50, 10)));
    expect(top.z).toBeLessThan(t.z[cell(30, 10)]!);
  });

  it('is null without lines', () => {
    expect(linesTop(t, [], S.bandM)).toBeNull();
  });
});

describe('typicalRun: the descent along one real run (#393)', () => {
  const top = { at: lonLatAt(30, 10), z: t.z[cell(30, 10)]! - S.bandM };
  // from the top, three runs go to column 40's road at row 70, one stops early at row 30; three runs from far off
  // (column 70) end lower at row 75, the loop's busiest end, but never pass the top
  const fromTop = [run([30, 10], [30, 60], [40, 70]), run([30, 10], [31, 40], [30, 60], [40, 70]), run([29, 10], [30, 40], [40, 50], [40, 70])];
  const early = run([30, 10], [30, 30]);
  const away = Array.from({ length: 4 }, () => run([70, 10], [70, 75]));

  it('ends where the runs from the top go, not at the busiest end of runs starting elsewhere', () => {
    expect(typicalRun(t, [...fromTop, early, ...away], top, S.nearM)!.end).toBe(cell(40, 70));
  });

  it('weighs an end by how far its runs drop: three runs to the road beat four that stop high', () => {
    const stops = Array.from({ length: 4 }, () => run([30, 10], [30, 25]));
    expect(typicalRun(t, [...fromTop, ...stops], top, S.nearM)!.end).toBe(cell(40, 70));
  });

  it('is the run keeping most to the busy corridor, a cell at a time: no straight jump anywhere', () => {
    const pick = typicalRun(t, [...fromTop, early], top, S.nearM)!;
    // the two runs down column 30 to row 60 share it; the one cutting across to column 40 at row 50 doesn't
    expect([fromTop[0]!.path, fromTop[1]!.path]).toContain(pick.path);
    const drawn = finishDescent(line(pick.path), lonLatAt(41, 71), S);
    expect(longest(drawn)).toBeLessThan(S.nearM);
  });

  it('is null for no runs', () => {
    expect(typicalRun(t, [], top, S.nearM)).toBeNull();
  });
});

describe('finishDescent (#348)', () => {
  it('ends exactly where the ride-out starts', () => {
    const end = lonLatAt(41, 71);
    const drawn = finishDescent(line(run([30, 10], [30, 60], [40, 70]).path), end, S);
    expect(drawn.at(-1)).toEqual(end);
    expect(drawn.length).toBeGreaterThan(3);
  });

  it('stops at its point nearest the end: it never runs past the ride-out’s start and back', () => {
    const end = lonLatAt(30, 40);
    const drawn = finishDescent(line(run([30, 10], [30, 70]).path), end, S);
    expect(drawn.every((p) => p[1] >= end[1] - 1e-9 || metresBetween(p, end) < S.nearM)).toBe(true);
    expect(drawn.length).toBeLessThan(40);
  });
});
