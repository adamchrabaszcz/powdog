import { describe, expect, it } from 'vitest';
import { densify, metresBetween } from './geometry.ts';
import { grades } from './grade.ts';
import type { LonLatEle } from './types.ts';

/** A line due south at 50°N, every 10 m, losing height at a constant angle. */
function line(deg: number): LonLatEle[] {
  const pts = densify([[15.5, 50.01], [15.5, 50]], 10);
  return pts.map((p) => [p[0], p[1], 1500 - metresBetween(pts[0]!, p) * Math.tan((deg * Math.PI) / 180)]);
}

describe('grades (#337, decision 4)', () => {
  it('gives about 20° everywhere on a constant 20° line', () => {
    for (const g of grades(line(20), 4)) expect(g).toBeCloseTo(20, 1);
  });

  it('gives 0 on the flat, one grade per point', () => {
    const flat = line(0);
    const g = grades(flat, 4);
    expect(g).toHaveLength(flat.length);
    expect(g.every((v) => v === 0)).toBe(true);
  });

  it('is the height lost over ± 4 points (about 90 m), so one bump doesn’t blotch the line', () => {
    const l = line(10);
    l[50] = [l[50]![0], l[50]![1], l[50]![2] + 3];
    const g = grades(l, 4);
    expect(g[50]).toBeCloseTo(10, 1); // its window's ends are off the bump
    expect(Math.max(...g)).toBeLessThan(13);
  });
});
