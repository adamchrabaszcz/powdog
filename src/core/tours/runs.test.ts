import { describe, expect, it } from 'vitest';
import { coverOf } from './cover.ts';
import { terrainOf } from './grid.ts';
import { buildMasks } from './masks.ts';
import { runDown } from './runs.ts';
import { DEFAULT_TOURS as S } from './settings.ts';
import { seededRandom, startCells } from './starts.ts';
import { PEAK, ROAD_ROW, VALLEY_ROW, at, syntheticElements, syntheticRaster } from './synthetic.fixture.ts';
import { effortOut, wayOutCells } from './way-out.ts';

const t = terrainOf(syntheticRaster());
const masks = buildMasks(t, syntheticElements(), S.cover.corridorMinForestCells);
const cover = coverOf(masks, S);
const wayOut = wayOutCells(t, masks, effortOut(t, masks, S.wayOut), S.wayOut.split);
const rand = seededRandom(S.seed);
const starts = startCells(t, masks, { peaks: [at(...PEAK)], liftTops: [], huts: [], shelters: [] }, S.starts, rand);
const runs = runDown({ terrain: t, masks, cover, wayOut, starts }, S, rand);
const xy = (i: number) => [i % t.w, Math.floor(i / t.w)] as const;

describe('runDown (#337)', () => {
  it('starts runs from the peak and from every few cells high up', () => {
    expect(starts.length).toBeGreaterThan(S.starts.perPeak);
    expect(runs.rounds).toHaveLength(S.runs.rounds);
    expect(runs.kept.length).toBeGreaterThan(starts.length / 2);
  });

  it('goes down the fall line: south, down the slope, far more than across it', () => {
    let along = 0;
    let across = 0;
    for (const r of runs.kept) {
      const [sx, sy] = xy(r.start);
      const [ex, ey] = xy(r.end);
      along += ey - sy;
      across += Math.abs(ex - sx);
    }
    expect(along).toBeGreaterThan(3 * across);
    // on the slope, nearly every step goes down it
    let downSteps = 0;
    let steps = 0;
    for (const r of runs.kept)
      for (let k = 1; k < r.path.length; k++)
        if (xy(r.path[k]!)[1] < VALLEY_ROW) {
          steps++;
          if (xy(r.path[k]!)[1] > xy(r.path[k - 1]!)[1]) downSteps++;
        }
    expect(downSteps / steps).toBeGreaterThan(0.9);
  });

  it('ends each kept run at its way out, the road along the valley floor, after dropping enough', () => {
    for (const r of runs.kept) {
      expect(Math.abs(xy(r.end)[1] - ROAD_ROW)).toBeLessThanOrEqual(S.wayOut.split.radiusCells);
      expect(r.dropM).toBeGreaterThanOrEqual(S.runs.keepMinDropM);
      expect(r.path[0]).toBe(r.start);
      expect(r.path.at(-1)).toBe(r.end);
    }
  });

  it('counts the runs through each cell and the way they went on', () => {
    const top = runs.kept[0]!.path[1]!;
    expect(runs.visits[top]).toBeGreaterThan(0);
    const nextSum = runs.next.slice(top * 8, top * 8 + 8).reduce((a, b) => a + b, 0);
    expect(nextSum).toBeGreaterThan(0);
  });

  it('draws the same runs from the same seed', () => {
    const r2 = seededRandom(S.seed);
    const again = runDown({ terrain: t, masks, cover, wayOut, starts: startCells(t, masks, { peaks: [at(...PEAK)], liftTops: [], huts: [], shelters: [] }, S.starts, r2) }, S, r2);
    expect(again.kept.map((r) => r.end)).toEqual(runs.kept.map((r) => r.end));
  });
});
