import { describe, expect, it } from 'vitest';
import { terrainOf } from './grid.ts';
import { mainDescent } from './merge-loop.ts';
import { DEFAULT_TOURS } from './settings.ts';
import { W, lonLatAt, syntheticRaster } from './synthetic.fixture.ts';

const t = terrainOf(syntheticRaster());
const cell = (x: number, y: number) => y * W + x;
/** A line straight down the slope at column x, from row y0 to y1. */
const down = (x: number, y0: number, y1: number, runs: number) => ({ cells: Array.from({ length: y1 - y0 + 1 }, (_, k) => cell(x, y0 + k)), runs });

describe('mainDescent (#337, #348)', () => {
  it('ends exactly where the ride-out starts, though the lines above it lie off to one side', () => {
    // the runs come down at columns 30 and 34; the ride-out starts well off them, at column 50
    const lines = [down(30, 10, 70, 40), down(34, 10, 70, 20)];
    const end = lonLatAt(50, 72);
    const line = mainDescent(t, lines, end, DEFAULT_TOURS.mainLine);
    expect(line.length).toBeGreaterThan(3);
    expect(line.at(-1)).toEqual(end);
    // the rest is still the smoothed centre of the runs, up at the top
    expect(line[0]![0]).toBeLessThan(lonLatAt(40, 10)[0]);
  });
});
