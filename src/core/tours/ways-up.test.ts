import { describe, expect, it } from 'vitest';
import { terrainOf } from './grid.ts';
import type { Masks } from './masks.ts';
import { DEFAULT_TOURS as S } from './settings.ts';
import type { Raster } from './types.ts';
import { traceUp, waysUp } from './ways-up.ts';

// A gentle slope of about 10° rising northwards, 21 × 30 cells, with a patch of 35° terrain right on the straight
// line from the bottom to the top. The patch is set in the slope directly: it's the way up's cost being tested.
const w = 21;
const h = 30;
const raster: Raster = {
  w,
  h,
  data: Float32Array.from({ length: w * h }, (_, i) => 1000 + (h - 1 - Math.floor(i / w)) * 30 * Math.tan((10 * Math.PI) / 180)),
  lon0: 15.5,
  lat0: 50.1,
  dlon: 1.5 / 3600,
  dlat: 1 / 3600,
};
const blank = (): Pick<Masks, 'cliff' | 'trail' | 'scrub' | 'forest'> => ({ cliff: new Uint8Array(w * h), trail: new Uint8Array(w * h), scrub: new Uint8Array(w * h), forest: new Uint8Array(w * h) });
const bottom = (h - 2) * w + 10;
const top = 1 * w + 10;
const patch = new Set<number>();
for (let y = 12; y <= 16; y++) for (let x = 8; x <= 12; x++) patch.add(y * w + x);

describe('waysUp (#337)', () => {
  it('goes straight up a plain slope', () => {
    const t = terrainOf(raster);
    const path = traceUp(waysUp(t, blank(), [bottom], S.up), top);
    expect(path[0]).toBe(bottom);
    expect(path.at(-1)).toBe(top);
    expect(path.some((c) => patch.has(c))).toBe(true);
  });

  it('avoids a patch steeper than 30° when a gentler way round exists', () => {
    const t = terrainOf(raster);
    for (const c of patch) t.slope[c] = 35;
    const search = waysUp(t, blank(), [bottom], S.up);
    const path = traceUp(search, top);
    expect(path.at(-1)).toBe(top);
    expect(path.some((c) => patch.has(c))).toBe(false);
    expect(path.every((c) => t.slope[c]! <= 30)).toBe(true);
    expect(search.root[top]).toBe(bottom);
  });

  it('takes a mapped trail where there is one, and never a cliff', () => {
    const t = terrainOf(raster);
    const m = blank();
    for (let y = 1; y < h - 1; y++) m.trail[y * w + 14] = 1; // a path up the slope, 4 cells east
    for (let y = 1; y < h - 1; y++) m.cliff[y * w + 6] = 1;
    const path = traceUp(waysUp(t, m, [bottom], S.up), top);
    expect(path.filter((c) => c % w === 14).length).toBeGreaterThan(h / 2);
    expect(path.some((c) => m.cliff[c])).toBe(false);
  });
});
