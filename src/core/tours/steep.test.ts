import { describe, expect, it } from 'vitest';
import { closeMask, polygonsOf, signedArea2, smoothRing, steepPolygons, traceRings } from './steep.ts';

/** A slope grid from rows of characters: '.' 0°, '3' 32°, '7' 37°, '#' 42°. */
function grid(rows: string[]) {
  const h = rows.length;
  const w = rows[0]!.length;
  const deg: Record<string, number> = { '.': 0, '3': 32, '7': 37, '#': 42 };
  return { w, h, slope: Float32Array.from(rows.join(''), (c) => deg[c]!) };
}

function inRing(x: number, y: number, ring: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Whether a cell's centre lies in a polygon (corner coordinates: cell (x, y)'s centre is at x + 0.5, y + 0.5). */
const covers = (poly: [number, number][][], x: number, y: number) => inRing(x + 0.5, y + 0.5, poly[0]!) && !poly.slice(1).some((h) => inRing(x + 0.5, y + 0.5, h));

describe('steep slopes (#337, decision 5)', () => {
  it('merges two patches one cell apart into one polygon', () => {
    const g = grid(['..........', '.33.33....', '.33.33....', '..........']);
    expect(steepPolygons(g, 30, 1, 3)).toHaveLength(1);
    expect(steepPolygons(g, 30, 0, 3)).toHaveLength(2); // without the closing they're two
  });

  it('keeps a lone steep cell, as a small smoothed shape around it', () => {
    const g = grid(['.....', '.....', '..3..', '.....', '.....']);
    const polys = steepPolygons(g, 30, 1, 3);
    expect(polys).toHaveLength(1);
    expect(polys[0]![0]!.length).toBeGreaterThan(8);
    expect(covers(polys[0]!, 2, 2)).toBe(true);
  });

  it('drops nothing: every steep cell is under or at the edge of a polygon of its class, patches far apart stay apart', () => {
    const rows = ['3.......3.', '..........', '...333....', '...3.3....', '...333....', '..........', '.......3..'];
    const g = grid(rows);
    const polys = steepPolygons(g, 30, 1, 3);
    expect(polys).toHaveLength(4);
    // smoothing rounds a patch's corners off, so a corner cell's centre may sit just outside its outline
    const near = (p: [number, number][][], x: number, y: number) => covers(p, x, y) || p[0]!.some(([px, py]) => Math.hypot(px - x - 0.5, py - y - 0.5) <= 1);
    rows.forEach((r, y) => [...r].forEach((c, x) => c === '3' && expect(polys.some((p) => near(p, x, y)), `${x},${y}`).toBe(true)));
  });

  it('puts the 35° patch inside the 30° one', () => {
    const g = grid(['........', '.333333.', '.377773.', '.37##73.', '.377773.', '.333333.', '........']);
    const [p30] = steepPolygons(g, 30, 1, 3);
    const [p35] = steepPolygons(g, 35, 1, 3);
    const [p40] = steepPolygons(g, 40, 1, 3);
    for (const [x, y] of p35![0]!) expect(inRing(x, y, p30![0]!)).toBe(true);
    for (const [x, y] of p40![0]!) expect(inRing(x, y, p35![0]!)).toBe(true);
  });

  it('outlines a ring with a hole as one polygon with its hole', () => {
    const mask = Uint8Array.from('.......' + '.xxxxx.' + '.x...x.' + '.x...x.' + '.xxxxx.' + '.......', (c) => (c === 'x' ? 1 : 0));
    const rings = traceRings(mask, 7, 6);
    expect(rings).toHaveLength(2);
    expect(rings.map((r) => Math.sign(signedArea2(r))).sort()).toEqual([-1, 1]);
    const polys = polygonsOf(rings);
    expect(polys).toHaveLength(1);
    expect(polys[0]).toHaveLength(2);
  });

  it('never eats into the mask when closing, even at the grid’s edge', () => {
    const mask = Uint8Array.from('x...' + '....' + '...x', (c) => (c === 'x' ? 1 : 0));
    const closed = closeMask(mask, 4, 3, 1);
    expect(closed[0]).toBe(1);
    expect(closed[11]).toBe(1);
  });

  it('smooths a ring into a closed one with eight times its points', () => {
    const square: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]];
    const r = smoothRing(square, 3);
    expect(r).toHaveLength(4 * 8 + 1);
    expect(r[0]).toEqual(r.at(-1));
  });
});
