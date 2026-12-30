// Where loops start and end (#337, ADR 0024): split mode's bases are car parks below the limit, those within
// `bases.mergeM` of each other one base (decision 7: Pilsko's resort has five within a few hundred metres); lift
// mode's are lift systems, one per ski area: lifts whose stations lie by one piste network, chained top to bottom or
// sharing a bottom station (#447). No I/O.

import { distanceKm } from '../stations.ts';
import { cellOfLonLat, emptyMask, markStrip, pieceLabels } from './area-mask.ts';
import { lineDistanceM } from './geometry.ts';
import { type Terrain, cellAt } from './grid.ts';
import { isParking, isPiste, isRiddenLift, lineOf, pointOf, tagsOf } from './osm.ts';
import type { ToursSettings } from './settings.ts';
import type { LatLon, LonLat, Mode, OsmElement } from './types.ts';

/** One place a base is made of: a car park, or a lift's bottom station. */
export interface BasePlace extends LatLon {
  name: string | null;
  cell: number;
}

export interface Base extends LatLon {
  mode: Mode;
  /** Its car parks (split) or bottom stations (lift); the base takes the name of the busiest. */
  places: BasePlace[];
  /** A lift system's name, its lifts' names joined; null for car parks. */
  name: string | null;
  /** Where its ways up start (the car parks, or the lifts' top stations) and its ride-outs end. */
  ups: number[];
  outs: number[];
}

/**
 * Seed clustering, no chaining: in the given order, each place not yet in a group starts one and takes every
 * ungrouped place within `mergeM` of it, so no member is farther than that from its group's first place (a town's
 * car parks a few hundred metres apart each don't become one base kilometres wide). Each group's indices, in order.
 */
export function mergeNear(points: LatLon[], mergeM: number): number[][] {
  const taken = new Uint8Array(points.length);
  const groups: number[][] = [];
  for (let seed = 0; seed < points.length; seed++) {
    if (taken[seed]) continue;
    const group = [seed];
    taken[seed] = 1;
    for (let k = seed + 1; k < points.length; k++)
      if (!taken[k] && distanceKm(points[seed]!, points[k]!) * 1000 <= mergeM) {
        group.push(k);
        taken[k] = 1;
      }
    groups.push(group);
  }
  return groups;
}

/** The car parks on the grid below the limit, one per cell, by OSM id: a stable order for the merge's seeds. */
export function carParks(t: Terrain, elements: OsmElement[], maxElevM: number): BasePlace[] {
  const seen = new Set<number>();
  const out: BasePlace[] = [];
  const byId = elements.filter((el) => isParking(tagsOf(el))).sort((a, b) => a.type.localeCompare(b.type) || a.id - b.id);
  for (const el of byId) {
    const tags = tagsOf(el);
    if (!isParking(tags)) continue;
    // a way's first point, as the prototype: its centre may lie off the tarmac
    const p = el.type === 'node' ? pointOf(el) : (el.geometry?.[0] ?? pointOf(el));
    if (!p) continue;
    const cell = cellAt(t, p);
    if (cell < 0 || t.z[cell]! >= maxElevM || seen.has(cell)) continue;
    seen.add(cell);
    out.push({ name: tags.name ?? null, lat: p.lat, lon: p.lon, cell });
  }
  return out;
}

/** Split mode's bases: car parks merged within `mergeM`, at their centroid. */
export function splitBases(parks: BasePlace[], mergeM: number): Base[] {
  return mergeNear(parks, mergeM).map((g) => {
    const places = g.map((k) => parks[k]!);
    const lat = places.reduce((a, p) => a + p.lat, 0) / places.length;
    const lon = places.reduce((a, p) => a + p.lon, 0) / places.length;
    const cells = places.map((p) => p.cell);
    return { mode: 'split', lat, lon, places, name: null, ups: cells, outs: cells };
  });
}

/** A lift by its two ends: the top is the higher one. */
export interface Lift {
  name: string;
  top: number;
  bottom: number;
  topAt: LatLon;
  bottomAt: LatLon;
}

/** The lifts on the grid people ride, both ends inside it. */
export function liftsOf(t: Terrain, elements: OsmElement[]): Lift[] {
  const out: Lift[] = [];
  for (const el of elements) {
    const tags = tagsOf(el);
    if (el.type !== 'way' || !isRiddenLift(tags) || !el.geometry?.length) continue;
    const a = el.geometry[0]!;
    const b = el.geometry.at(-1)!;
    const ca = cellAt(t, a);
    const cb = cellAt(t, b);
    if (ca < 0 || cb < 0 || ca === cb) continue;
    const aTop = t.z[ca]! > t.z[cb]!;
    out.push({ name: tags.name ?? tags.aerialway ?? 'lift', top: aTop ? ca : cb, bottom: aTop ? cb : ca, topAt: aTop ? a : b, bottomAt: aTop ? b : a });
  }
  return out;
}

/**
 * Every ridden lift's top station (`isRiddenLift`, #354), for runs to start from. Its name, for naming a
 * loop's top, is "top of <the lift's name>", only from a real `name` tag: null without one, never a tag's value (#345).
 */
export function liftTops(t: Terrain, elements: OsmElement[]): { name: string | null; lat: number; lon: number }[] {
  const out: { name: string | null; lat: number; lon: number }[] = [];
  for (const el of elements) {
    const tags = tagsOf(el);
    if (el.type !== 'way' || !isRiddenLift(tags) || !el.geometry?.length) continue;
    const a = el.geometry[0]!;
    const b = el.geometry.at(-1)!;
    const ca = cellAt(t, a);
    const cb = cellAt(t, b);
    const za = ca >= 0 ? t.z[ca]! : 0;
    const zb = cb >= 0 ? t.z[cb]! : 0;
    const top = za > zb ? a : b;
    if (cellAt(t, top) >= 0) out.push({ name: tags.name ? `top of ${tags.name}` : null, lat: top.lat, lon: top.lon });
  }
  return out;
}

/** The mapped downhill pistes' lines (`isPiste` ways), for the lift systems (#447). */
export function pisteLines(elements: OsmElement[]): LonLat[][] {
  return elements.flatMap((el) => (el.type === 'way' && el.geometry?.length && isPiste(tagsOf(el)) ? [lineOf(el.geometry)] : []));
}

/**
 * Each piste's network: pistes within `joinM` of each other are one, each drawn on the grid as a strip of half that
 * each side and the strips joined where they touch; -1 for a piste off the grid.
 */
export function pisteNetworks(t: Terrain, pistes: LonLat[][], joinM: number): number[] {
  const mask = emptyMask(t);
  for (const line of pistes) markStrip(t, mask, line, joinM / 2);
  const label = pieceLabels(t, mask);
  return pistes.map((line) => {
    for (const p of line) {
      const c = cellOfLonLat(t, p);
      if (c >= 0 && label[c]! >= 0) return label[c]!;
    }
    return -1;
  });
}

const metres = (a: LatLon, b: LatLon) => distanceKm(a, b) * 1000;

/**
 * Lift mode's bases, one per ski area (#447): lifts with a top or bottom station within `stationPisteM` of one piste
 * network (`pisteNetworks`, pistes within `pisteJoinM` of each other), a top within `liftLinkM` of another's bottom
 * (it rides on into it), or bottoms within `liftLinkM` of each other (one station) ride as one system.
 */
export function liftBases(t: Terrain, lifts: Lift[], pistes: LonLat[][], s: Pick<ToursSettings['loops'], 'liftLinkM' | 'stationPisteM' | 'pisteJoinM'>): Base[] {
  const root = lifts.map((_, k) => k);
  const find = (k: number): number => (root[k] === k ? k : (root[k] = find(root[k]!)));
  const join = (a: number, b: number) => (root[find(a)] = find(b));
  // stations by one piste network: the network's first lift takes every other
  const nets = pisteNetworks(t, pistes, s.pisteJoinM);
  const firstOnNet = new Map<number, number>();
  lifts.forEach((l, k) => {
    for (const at of [l.topAt, l.bottomAt])
      pistes.forEach((line, j) => {
        const net = nets[j]!;
        if (net < 0 || lineDistanceM([at.lon, at.lat], line) > s.stationPisteM) return;
        const first = firstOnNet.get(net);
        if (first === undefined) firstOnNet.set(net, k);
        else join(k, first);
      });
  });
  for (let a = 0; a < lifts.length; a++)
    for (let b = 0; b < lifts.length; b++)
      if (a !== b && (metres(lifts[a]!.topAt, lifts[b]!.bottomAt) <= s.liftLinkM || metres(lifts[a]!.bottomAt, lifts[b]!.bottomAt) <= s.liftLinkM)) join(a, b);
  const groups = new Map<number, Lift[]>();
  lifts.forEach((l, k) => groups.set(find(k), [...(groups.get(find(k)) ?? []), l]));
  return [...groups.values()].map((g) => {
    const low = g.reduce((m, l) => (t.z[l.bottom]! < t.z[m.bottom]! ? l : m));
    return {
      mode: 'lift',
      lat: low.bottomAt.lat,
      lon: low.bottomAt.lon,
      places: g.map((l) => ({ name: l.name, lat: l.bottomAt.lat, lon: l.bottomAt.lon, cell: l.bottom })),
      name: [...new Set(g.map((l) => l.name))].join(' + '),
      ups: g.map((l) => l.top),
      outs: g.map((l) => l.bottom),
    };
  });
}
