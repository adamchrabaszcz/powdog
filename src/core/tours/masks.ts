// OpenStreetMap drawn onto the grid (#337, ADR 0024): per cell, the cover (forest, dwarf pine, village), cliffs,
// mapped lines by kind, roads, marked trails' colours, and corridors (open cells hemmed in by forest). The model's
// inputs only: forest and meadows never go into the file. No I/O.

import { type Terrain, inside, xOf, yOf } from './grid.ts';
import {
  TRAIL_COLOURS,
  isCliff,
  isForest,
  isHikingRoute,
  isOldPiste,
  isPiste,
  isRoad,
  isScrub,
  isSkitour,
  isTown,
  isTrailWay,
  lineOf,
  memberLines,
  ringsOf,
  tagsOf,
  trailColour,
} from './osm.ts';
import type { LonLat, OsmElement } from './types.ts';

/** The mapped line on a cell, the strongest kept: none, a path or track, a hiking route, a piste, a ski-touring route. */
export const TRAIL = { none: 0, path: 1, hiking: 2, piste: 3, skitour: 4 } as const;

export interface Masks {
  forest: Uint8Array;
  scrub: Uint8Array;
  town: Uint8Array;
  cliff: Uint8Array;
  /** `TRAIL`'s kinds. */
  trail: Uint8Array;
  road: Uint8Array;
  /** A marked trail's colour: `TRAIL_COLOURS` index + 1. */
  hike: Uint8Array;
  corridor: Uint8Array;
}

/** Fills an area's rings into a mask (even-odd, so holes stay out), by scanlines through cell centres. */
export function fillRings(t: Terrain, mask: Uint8Array, rings: LonLat[][], value = 1): void {
  const edges: [number, number, number, number][] = [];
  for (const r of rings) for (let i = 0; i < r.length - 1; i++) edges.push([xOf(t, r[i]![0]), yOf(t, r[i]![1]), xOf(t, r[i + 1]![0]), yOf(t, r[i + 1]![1])]);
  if (!edges.length) return;
  let top = Infinity;
  let bottom = -Infinity;
  for (const [, ay, , by] of edges) {
    top = Math.min(top, ay, by);
    bottom = Math.max(bottom, ay, by);
  }
  for (let y = Math.max(0, Math.ceil(top)); y <= Math.min(t.h - 1, Math.floor(bottom)); y++) {
    const xs: number[] = [];
    for (const [ax, ay, bx, by] of edges) if (ay <= y !== by <= y) xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) for (let x = Math.max(0, Math.ceil(xs[i]!)); x <= Math.min(t.w - 1, Math.floor(xs[i + 1]!)); x++) mask[y * t.w + x] = value;
  }
}

/** Marks the cells a line passes through; by default a cell keeps the higher of its value and this one. */
export function drawLine(t: Terrain, mask: Uint8Array, line: LonLat[], value = 1, keepHigher = true): void {
  for (let i = 0; i < line.length - 1; i++) {
    const ax = xOf(t, line[i]![0]);
    const ay = yOf(t, line[i]![1]);
    const bx = xOf(t, line[i + 1]![0]);
    const by = yOf(t, line[i + 1]![1]);
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) * 2));
    for (let k = 0; k <= steps; k++) {
      const x = Math.round(ax + ((bx - ax) * k) / steps);
      const y = Math.round(ay + ((by - ay) * k) / steps);
      if (inside(t, x, y) && (!keepHigher || mask[y * t.w + x]! < value)) mask[y * t.w + x] = value;
    }
  }
}

function allRings(el: OsmElement): LonLat[][] {
  const { outer, inner } = ringsOf(el);
  return [...outer, ...inner];
}

/** Open cells with at least `minForest` forest cells among the 25 around them: an old piste, a cut line, a glade. */
export function corridors(t: Terrain, m: Pick<Masks, 'forest' | 'scrub' | 'town'>, minForest: number): Uint8Array {
  const out = new Uint8Array(t.n);
  for (let y = 2; y < t.h - 2; y++)
    for (let x = 2; x < t.w - 2; x++) {
      const i = y * t.w + x;
      if (m.forest[i] || m.scrub[i] || m.town[i]) continue;
      let f = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if (m.forest[(y + dy) * t.w + x + dx]) f++;
      if (f >= minForest) out[i] = 1;
    }
  return out;
}

export function buildMasks(t: Terrain, elements: OsmElement[], corridorMinForestCells: number): Masks {
  const mk = () => new Uint8Array(t.n);
  const m: Masks = { forest: mk(), scrub: mk(), town: mk(), cliff: mk(), trail: mk(), road: mk(), hike: mk(), corridor: mk() };
  for (const el of elements) {
    const tags = tagsOf(el);
    if (el.type !== 'node') {
      if (isForest(tags)) fillRings(t, m.forest, allRings(el));
      else if (isScrub(tags)) fillRings(t, m.scrub, allRings(el));
      else if (isTown(tags)) fillRings(t, m.town, allRings(el));
    }
    if (el.type === 'way' && el.geometry) {
      const line = lineOf(el.geometry);
      if (isCliff(tags)) drawLine(t, m.cliff, line);
      if (isSkitour(tags)) drawLine(t, m.trail, line, TRAIL.skitour);
      else if (isPiste(tags) || isOldPiste(tags)) drawLine(t, m.trail, line, TRAIL.piste);
      else if (isTrailWay(tags)) drawLine(t, m.trail, line, TRAIL.path);
      if (isRoad(tags)) drawLine(t, m.road, line);
    }
    if (isHikingRoute(el)) {
      const colour = trailColour(tags);
      const c = colour ? TRAIL_COLOURS.indexOf(colour) + 1 : 0;
      for (const l of memberLines(el)) {
        drawLine(t, m.trail, l, TRAIL.hiking);
        if (c) drawLine(t, m.hike, l, c, false);
      }
    }
  }
  m.corridor = corridors(t, m, corridorMinForestCells);
  return m;
}
