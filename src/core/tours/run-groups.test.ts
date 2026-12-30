import { describe, expect, it } from 'vitest';
import { terrainOf } from './grid.ts';
import { groupsByWay } from './run-groups.ts';
import type { KeptRun } from './runs.ts';
import { DEFAULT_TOURS as S } from './settings.ts';
import { ROAD_ROW, syntheticRaster } from './synthetic.fixture.ts';

const t = terrainOf(syntheticRaster());
const cell = (x: number, y: number) => y * t.w + x;

/** `n` runs straight down the column `x`, from row 10 to the road. */
function down(x: number, n: number): KeptRun[] {
  const path = Int32Array.from({ length: ROAD_ROW - 9 }, (_, k) => cell(x, 10 + k));
  return Array.from({ length: n }, () => ({ start: path[0]!, end: path.at(-1)!, dropM: t.z[path[0]!]! - t.z[path.at(-1)!]!, path }));
}

describe('groupsByWay (#373)', () => {
  it('puts two ways down from one base in two groups, and a way down under the floor in the biggest', () => {
    const kept = [...down(10, 150), ...down(60, 120), ...down(35, 20)];
    const ks = kept.map((_, k) => k);
    // the floor: max(15% of 290, 100) = 100 runs, so the third way's 20 aren't a group of their own
    expect(Math.max(S.loops.groupMinShare * ks.length, S.loops.groupMinRuns)).toBe(100);
    const groups = groupsByWay(t, kept, ks, S);
    expect(groups).toHaveLength(2);
    expect([...groups[0]!].sort((a, b) => a - b)).toEqual([...ks.slice(0, 150), ...ks.slice(270)]);
    expect([...groups[1]!].sort((a, b) => a - b)).toEqual(ks.slice(150, 270));
  });

  it('keeps a way down that has enough runs as its own group', () => {
    const kept = [...down(10, 150), ...down(60, 120), ...down(35, 110)];
    const groups = groupsByWay(t, kept, kept.map((_, k) => k), S);
    expect(groups.map((g) => g.length)).toEqual([150, 120, 110]);
  });

  it('keeps a lift base’s way down of groupMinRuns that split’s share would fold into the biggest (#447)', () => {
    // a whole ski area's runs: 15% of 1020 is 153, more than the second way's 120
    const kept = [...down(10, 900), ...down(60, 120)];
    const ks = kept.map((_, k) => k);
    expect(groupsByWay(t, kept, ks, S).map((g) => g.length)).toEqual([1020]);
    expect(groupsByWay(t, kept, ks, S, S.loops.groupMinShare).map((g) => g.length)).toEqual([1020]);
    // lift mode's share is 0: only groupMinRuns counts
    expect(groupsByWay(t, kept, ks, S, S.loops.liftGroupMinShare).map((g) => g.length)).toEqual([900, 120]);
    expect(groupsByWay(t, [...down(10, 900), ...down(60, 90)], ks.slice(0, 990), S, S.loops.liftGroupMinShare)).toHaveLength(1);
  });

  it('keeps runs sharing most of their way in one group', () => {
    // one column over: the same blocks most of the way
    const kept = [...down(8, 150), ...down(9, 120)];
    expect(groupsByWay(t, kept, kept.map((_, k) => k), S)).toHaveLength(1);
  });
});
