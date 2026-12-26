// Steep slopes (#337, ADR 0024, decision 5): per class (30, 35, 40°), the cells at least that steep, closed by one
// cell so patches a cell apart become one, outlined into polygons with their holes, then smoothed (the turns'
// midpoints, then Chaikin passes) so the 30 m stairs don't show. Nothing is dropped: a lone steep cell stays, as
// a small round shape. Safety: these are always drawn, never hidden or softened (ADR 0024). No I/O.

import { type Terrain } from './grid.ts';

/** Cells at least `deg` steep. Classes are "over 30°", "over 35°"…, so a steeper class lies inside a gentler one. */
export function steepMask(t: Pick<Terrain, 'slope'>, deg: number): Uint8Array {
  return Uint8Array.from(t.slope, (s) => (s >= deg ? 1 : 0));
}

/** A square (8-neighbour) max or min filter of radius r; beyond the grid counts as `outside`. */
function filter(mask: Uint8Array, w: number, h: number, r: number, max: boolean, outside: number): Uint8Array {
  const pick = max ? Math.max : Math.min;
  const rows = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = mask[y * w + x]!;
      for (let k = -r; k <= r; k++) v = pick(v, x + k < 0 || x + k >= w ? outside : mask[y * w + x + k]!);
      rows[y * w + x] = v;
    }
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = rows[y * w + x]!;
      for (let k = -r; k <= r; k++) v = pick(v, y + k < 0 || y + k >= h ? outside : rows[(y + k) * w + x]!);
      out[y * w + x] = v;
    }
  return out;
}

/**
 * Morphological closing: dilate then erode by `r` cells, 8-neighbour. Beyond the grid counts as set while eroding,
 * so cells at the edge aren't eaten; and every cell of the mask stays, whatever happens around it.
 */
export function closeMask(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r <= 0) return Uint8Array.from(mask);
  const closed = filter(filter(mask, w, h, r, true, 0), w, h, r, false, 1);
  for (let i = 0; i < mask.length; i++) if (mask[i]) closed[i] = 1;
  return closed;
}

/** A ring in corner coordinates: corner (cx, cy) is the north-west corner of cell (cx, cy). Closed (last = first). */
export type CornerRing = [number, number][];

/** Steps along cell edges: east, south, west, north (clockwise on the map, y growing southwards). */
const STEP: readonly [number, number][] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

/**
 * The mask's outlines: every edge between a set cell and an unset one (or the grid's edge), directed with the set
 * cell on its right, chained into rings. Where two cells touch only at a corner the ring turns into its own cell,
 * so rings never touch themselves. Outer rings run clockwise on the map, holes anticlockwise. Every cell corner on
 * the way is kept, so a straight edge stays straight when smoothed (only its ends round off), not cut to a diamond.
 */
export function traceRings(mask: Uint8Array, w: number, h: number): CornerRing[] {
  const W = w + 1;
  const set = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  // per vertex, the directions of the edges leaving it, one bit each
  const out = new Uint8Array(W * (h + 1));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!set(x, y)) continue;
      if (!set(x, y - 1)) out[y * W + x]! |= 1 << 0;
      if (!set(x + 1, y)) out[y * W + x + 1]! |= 1 << 1;
      if (!set(x, y + 1)) out[(y + 1) * W + x + 1]! |= 1 << 2;
      if (!set(x - 1, y)) out[(y + 1) * W + x]! |= 1 << 3;
    }
  const rings: CornerRing[] = [];
  for (let start = 0; start < out.length; start++) {
    while (out[start]) {
      const startDir = [0, 1, 2, 3].find((d) => out[start]! & (1 << d))!;
      out[start] = out[start]! & ~(1 << startDir);
      const ring: CornerRing = [];
      let v = start;
      let dir = startDir;
      for (let guard = 0; guard <= 4 * out.length; guard++) {
        const nv = v + STEP[dir]![1] * W + STEP[dir]![0];
        // the next edge from nv: right turn first (into this ring's own cell), then straight, then left;
        // back at the start, the first edge (already taken) closes the ring when the rule picks it
        const free = out[nv]! | (nv === start ? 1 << startDir : 0);
        const nd = [(dir + 1) % 4, dir, (dir + 3) % 4].find((d) => free & (1 << d));
        if (nd === undefined) break; // can't happen on a mask's outline; never loop on a broken one
        ring.push([nv % W, Math.floor(nv / W)]);
        if (nv === start && nd === startDir) break;
        out[nv] = out[nv]! & ~(1 << nd);
        v = nv;
        dir = nd;
      }
      if (ring.length >= 4) {
        ring.push(ring[0]!);
        rings.push(ring);
      }
    }
  }
  return rings;
}

/** Twice the signed area: positive for rings running clockwise on the map (outer rings, y growing southwards). */
export function signedArea2(ring: readonly [number, number][]): number {
  let a = 0;
  for (let k = 0; k + 1 < ring.length; k++) a += ring[k]![0] * ring[k + 1]![1] - ring[k + 1]![0] * ring[k]![1];
  return a;
}

function inRing(x: number, y: number, ring: readonly [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** A point inside the hole: the cell on the left of its first edge (holes have the unset cells on their left). */
function holeCell(ring: CornerRing): [number, number] {
  const [ax, ay] = ring[0]!;
  const [bx, by] = ring[1]!;
  const dx = Math.sign(bx - ax);
  const dy = Math.sign(by - ay);
  // left of the direction (dx, dy) on a y-down map is (dy, −dx); the cell centre half a step along and half across
  return [ax + dx * 0.5 + dy * 0.5, ay + dy * 0.5 - dx * 0.5];
}

/** Rings grouped into polygons: each outer ring with the holes whose nearest enclosing outer it is. */
export function polygonsOf(rings: CornerRing[]): CornerRing[][] {
  const outers = rings.filter((r) => signedArea2(r) > 0);
  const holes = rings.filter((r) => signedArea2(r) < 0);
  const boxes = outers.map((r) => {
    const xs = r.map((p) => p[0]);
    const ys = r.map((p) => p[1]);
    return { w: Math.min(...xs), e: Math.max(...xs), n: Math.min(...ys), s: Math.max(...ys), area: signedArea2(r) };
  });
  const polys: CornerRing[][] = outers.map((r) => [r]);
  for (const hole of holes) {
    const [x, y] = holeCell(hole);
    let best = -1;
    for (let k = 0; k < outers.length; k++) {
      const b = boxes[k]!;
      if (x < b.w || x > b.e || y < b.n || y > b.s) continue;
      if ((best < 0 || b.area < boxes[best]!.area) && inRing(x, y, outers[k]!)) best = k;
    }
    if (best >= 0) polys[best]!.push(hole);
  }
  return polys;
}

/** A closed ring smoothed: the midpoints of its edges, then Chaikin's corner cutting `passes` times. */
export function smoothRing(ring: readonly [number, number][], passes: number): [number, number][] {
  const open = ring.slice(0, -1);
  let r: [number, number][] = open.map((p, k) => {
    const q = open[(k + 1) % open.length]!;
    return [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  });
  for (let pass = 0; pass < passes; pass++) {
    const next: [number, number][] = [];
    for (let k = 0; k < r.length; k++) {
      const p = r[k]!;
      const q = r[(k + 1) % r.length]!;
      next.push([0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]], [0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]]);
    }
    r = next;
  }
  return [...r, r[0]!];
}

/** One class's polygons, smoothed, in corner coordinates. */
export function steepPolygons(t: Pick<Terrain, 'slope' | 'w' | 'h'>, deg: number, closingCells: number, passes: number): [number, number][][][] {
  const mask = closeMask(steepMask(t, deg), t.w, t.h, closingCells);
  return polygonsOf(traceRings(mask, t.w, t.h)).map((poly) => poly.map((ring) => smoothRing(ring, passes)));
}

/** Corner coordinates to [lon, lat]: corner (cx, cy) is half a cell north-west of cell (cx, cy)'s centre. */
export const cornerLonLat = (t: Pick<Terrain, 'lon0' | 'lat0' | 'dlon' | 'dlat'>, [cx, cy]: readonly [number, number]): [number, number] => [
  t.lon0 + (cx - 0.5) * t.dlon,
  t.lat0 - (cy - 0.5) * t.dlat,
];
