import { describe, expect, it } from 'vitest';
import { coverOf } from './cover.ts';
import { terrainOf } from './grid.ts';
import { buildMasks } from './masks.ts';
import { runDown } from './runs.ts';
import { DEFAULT_TOURS as S } from './settings.ts';
import { STREAM, startCells, streamOf } from './starts.ts';
import { PEAK, ROAD_ROW, SLOPE_DEG, VALLEY_ROW, at, syntheticElements, syntheticRaster } from './synthetic.fixture.ts';
import { effortOut, wayOutCells } from './way-out.ts';

const t = terrainOf(syntheticRaster());
const masks = buildMasks(t, syntheticElements(), S.cover.corridorMinForestCells);
const cover = coverOf(masks, S);
const wayOut = wayOutCells(t, masks, effortOut(t, masks, S.wayOut), S.wayOut.split);
const points = { peaks: [at(...PEAK)], liftTops: [], huts: [], shelters: [] };
const starts = startCells(t, masks, points, S.starts, S.seed);
const runs = runDown({ terrain: t, masks, cover, wayOut, starts }, S);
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
    const again = runDown({ terrain: t, masks, cover, wayOut, starts: startCells(t, masks, points, S.starts, S.seed) }, S);
    expect(again.kept.map((r) => r.end)).toEqual(runs.kept.map((r) => r.end));
  });
});

describe('steep terrain (#346)', () => {
  // the west half's slope steepens to 48° between rows 40 and 50, easing into the 18° slope over columns 30–40
  const dy = (1 / 3600) * 110_574;
  const rise = 10 * dy * (Math.tan((48 * Math.PI) / 180) - Math.tan((SLOPE_DEG * Math.PI) / 180));
  const west = (x: number) => Math.min(1, Math.max(0, (40 - x) / 10));
  const band = (y: number) => (y <= 40 ? 1 : y >= 50 ? 0 : (50 - y) / 10);
  const steep = terrainOf(syntheticRaster((x, y) => rise * west(x) * band(y)));
  const sm = buildMasks(steep, syntheticElements(), S.cover.corridorMinForestCells);
  const sw = wayOutCells(steep, sm, effortOut(steep, sm, S.wayOut), S.wayOut.split);
  const st = startCells(steep, sm, points, S.starts, S.seed);
  const run = (maxSlopeDeg: number) => runDown({ terrain: steep, masks: sm, cover: coverOf(sm, S), wayOut: sw, starts: st }, { ...S, runs: { ...S.runs, maxSlopeDeg } }).kept;
  // the cells a run steps into: its start is where it was set down
  const over45 = (kept: ReturnType<typeof run>) => kept.filter((r) => [...r.path.slice(1)].some((i) => steep.slope[i]! > 45)).length;

  it('never steps into a cell over 45°, where 50° let runs through the band', () => {
    expect(over45(run(50))).toBeGreaterThan(0);
    const kept = run(S.runs.maxSlopeDeg);
    expect(kept.length).toBeGreaterThan(0);
    expect(over45(kept)).toBe(0);
  });
});

describe('own streams per start and run (#424)', () => {
  // a second peak on the ridge, away from the first
  const more = { ...points, peaks: [...points.peaks, at(15, 4)] };
  const added = startCells(t, masks, more, S.starts, S.seed);

  it('leaves every other start’s jittered cell where it was when a start is added', () => {
    expect(added.length).toBe(starts.length + S.starts.perPeak);
    // the new peak's starts come right after the first peak's; every other start is the same cell in the same order
    const without = [...added.slice(0, S.starts.perPeak), ...added.slice(2 * S.starts.perPeak)];
    expect(without).toEqual([...starts]);
  });

  it('draws the same numbers for a start whatever other starts there are, and other numbers for its run', () => {
    const c = starts[0]!;
    const a = streamOf(S.seed, STREAM.jitter, c, 0);
    const b = streamOf(S.seed, STREAM.jitter, c, 0);
    const draws = (r: () => number) => Array.from({ length: 4 }, () => r());
    expect(draws(a)).toEqual(draws(b));
    expect(draws(streamOf(S.seed, STREAM.run, c, 0))).not.toEqual(draws(streamOf(S.seed, STREAM.jitter, c, 0)));
    expect(draws(streamOf(S.seed, STREAM.jitter, c, 1))).not.toEqual(draws(streamOf(S.seed, STREAM.jitter, c, 0)));
  });

  it('walks each run the same way when another start is added, but for the marks runs leave', () => {
    // the marks weigh nothing: each run's walk is its own stream's alone
    const one = { ...S, runs: { ...S.runs, markWeight: 0 } };
    const run = (st: Int32Array) => runDown({ terrain: t, masks, cover, wayOut, starts: st }, one).kept.map((r) => [...r.path].join());
    const before = run(starts);
    const after = new Set(run(added));
    for (const p of before) expect(after.has(p)).toBe(true);
  });
});
