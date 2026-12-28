import { describe, expect, it } from 'vitest';
import type { Base } from './bases.ts';
import { cutToWayHome } from './cut-back.ts';
import { terrainOf } from './grid.ts';
import { exitsAt } from './ride-out.ts';
import type { KeptRun } from './runs.ts';
import { DEFAULT_TOURS as S } from './settings.ts';
import { CAR_PARK, ROAD_ROW, at, syntheticRaster } from './synthetic.fixture.ts';

const t = terrainOf(syntheticRaster());
const cell = (x: number, y: number) => y * t.w + x;

// the valley road runs from the car park to x = 35; east of a gap, another stretch of it leads nowhere near the car.
// A trail crosses the slope at row 50 and comes down at x = 30 to the road.
const trail = new Uint8Array(t.n);
const road = new Uint8Array(t.n);
for (let x = 2; x <= 35; x++) road[cell(x, ROAD_ROW)] = 1;
for (let x = 48; x <= 77; x++) road[cell(x, ROAD_ROW)] = 1;
for (let x = 30; x <= 45; x++) trail[cell(x, 50)] = 1;
for (let y = 50; y <= ROAD_ROW; y++) trail[cell(30, y)] = 1;
const park = cell(...CAR_PARK);
const base: Base = { mode: 'split', ...at(...CAR_PARK), places: [{ name: 'Example car park', ...at(...CAR_PARK), cell: park }], name: null, ups: [park], outs: [park] };

/** A run through the corners given, a cell at a time, straight or diagonal. */
function run(...corners: [number, number][]): KeptRun {
  let [x, y] = corners[0]!;
  const cells = [cell(x, y)];
  for (const [tx, ty] of corners.slice(1))
    while (x !== tx || y !== ty) {
      x += Math.sign(tx - x);
      y += Math.sign(ty - y);
      cells.push(cell(x, y));
    }
  const path = Int32Array.from(cells);
  return { start: path[0]!, end: path.at(-1)!, dropM: t.z[path[0]!]! - t.z[path.at(-1)!]!, path };
}

const cut = (kept: KeptRun[]) => cutToWayHome(t, { trail, road }, kept, [base], 'split', S);

describe('cutToWayHome (#373)', () => {
  it('cuts a run past the trail into the valley with no way home back to the lowest cell near the trail', () => {
    const past = run([34, 10], [34, 60], [50, 76], [50, ROAD_ROW]);
    const [r, ...more] = cut([past]);
    expect(more).toEqual([]);
    // three cells below the trail, the farthest a way out reaches
    const q = past.path.indexOf(cell(34, 53));
    expect(r!.start).toBe(past.start);
    expect(r!.end).toBe(cell(34, 53));
    expect(Array.from(r!.path)).toEqual(Array.from(past.path.slice(0, q + 1)));
    expect(r!.dropM).toBeCloseTo(t.z[past.start]! - t.z[cell(34, 53)]!, 6);
  });

  it('returns no run whose end has a way home', () => {
    const home = run([25, 10], [25, ROAD_ROW]);
    expect(cut([home])).toEqual([]);
    const past = run([34, 10], [34, 60], [50, 76], [50, ROAD_ROW]);
    expect(cut([home, past]).map((r) => r.start)).toEqual([past.start]);
  });

  it('finds a way home exactly where a loop’s ride-out can start (`exitsAt`, shared with loops.ts)', () => {
    const R = S.wayOut.split.radiusCells;
    // the cut's end reaches the trail three cells up, with the climb to it; one cell lower reaches no mapped line
    const ways = exitsAt(t, { trail, road }, cell(34, 53), R);
    expect(ways).toContainEqual([cell(34, 50), Math.max(0, t.z[cell(34, 50)]! - t.z[cell(34, 53)]!)]);
    expect(ways.every(([j]) => trail[j] || road[j])).toBe(true);
    expect(exitsAt(t, { trail, road }, cell(34, 54), R)).toEqual([]);
  });

  it('leaves out a run whose cut drops less than keepMinDropM', () => {
    // from just above the trail: cut three cells below it, it drops about 70 m
    const short = run([34, 46], [34, 60], [50, 76], [50, ROAD_ROW]);
    expect(t.z[short.start]! - t.z[cell(34, 53)]!).toBeLessThan(S.runs.keepMinDropM);
    expect(cut([short])).toEqual([]);
  });
});
