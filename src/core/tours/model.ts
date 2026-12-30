// The tours model end to end for one spot (#337, ADR 0024): the terrain and OpenStreetMap's masks, the runs down
// per mode (each mode decides what a way out is), the loops for each mode's bases, and the massif's ways down from
// the split runs and the lift tops' runs drawn apart. Plain data in, plain data out; the file is assembled from it in `tours-file.ts`. No I/O.

import { type Base, carParks, liftBases, liftTops, liftsOf, pisteLines, splitBases } from './bases.ts';
import { coverOf } from './cover.ts';
import { type DownLine, downLines, withTops } from './down-lines.ts';
import type { NamedLine, NamedPlace, NamedRoute, PlaceKind } from './facts.ts';
import { type Terrain, cellAt, heightAt, terrainOf } from './grid.ts';
import { type Loop, findLoops } from './loops.ts';
import { type Masks, buildMasks } from './masks.ts';
import { isHikingRoute, isHut, isPeak, isSettlement, isShelter, isStream, lineOf, memberLines, osmRef, pointOf, tagsOf, trailColour } from './osm.ts';
import { type Runs, joinRuns, runDown } from './runs.ts';
import type { ToursSettings } from './settings.ts';
import { pointStarts, startCells } from './starts.ts';
import { MODES, type LatLon, type Mode, type OsmElement, type Raster } from './types.ts';
import { effortOut, wayOutCells } from './way-out.ts';

/** A named peak: the tops the massif's ways down are told apart by. */
export interface Peak extends LatLon {
  id: string;
  name: string;
}

export interface ModelResult {
  terrain: Terrain;
  masks: Masks;
  /** The massif's ways down (from split mode's runs and the lift tops' own, #424), each with its top as an index into `peaks`. */
  down: DownLine[];
  peaks: Peak[];
  /** Named peaks, huts and lift tops, each with its kind, for naming a loop's top (#345); and named settlements, for its bottom (#426). */
  places: NamedPlace[];
  /** Named streams and rivers, for telling twin loops apart by the one they go down (#426). */
  streams: NamedLine[];
  /** Marked hiking routes, for telling twin loops apart by the one their ride-out follows (#426). */
  routes: NamedRoute[];
  loops: Loop[];
  /** Per mode: runs kept and dropped per round, how many bases. */
  log: Record<Mode, { rounds: Runs['rounds']; kept: number; bases: number; loops: number }>;
}

function pointsWhere(elements: OsmElement[], test: (el: OsmElement) => boolean): LatLon[] {
  return elements.flatMap((el) => {
    const p = test(el) ? pointOf(el) : null;
    return p ? [p] : [];
  });
}

/** Each kept run's top: the named peak nearest its start, by index, or -1 without any. */
function runTops(t: Terrain, runs: Runs, peaks: Peak[]): Int32Array {
  const cells = peaks.map((p) => cellAt(t, p));
  return Int32Array.from(runs.kept, (r) => {
    let best = -1;
    let bestD = Infinity;
    const x = r.start % t.w;
    const y = Math.floor(r.start / t.w);
    cells.forEach((c, k) => {
      if (c < 0) return;
      const d = ((c % t.w) - x) ** 2 * t.dx ** 2 + (Math.floor(c / t.w) - y) ** 2 * t.dy ** 2;
      if (d < bestD) [best, bestD] = [k, d];
    });
    return best;
  });
}

export function runModel(raster: Raster, elements: OsmElement[], s: ToursSettings): ModelResult {
  const t = terrainOf(raster);
  const masks = buildMasks(t, elements, s.cover.corridorMinForestCells);
  const cover = coverOf(masks, s);
  const effort = effortOut(t, masks, s.wayOut);
  const allPeaks = pointsWhere(elements, isPeak).filter((p) => cellAt(t, p) >= 0);
  const peaks: Peak[] = elements.flatMap((el) => {
    const p = isPeak(el) && tagsOf(el).name ? pointOf(el) : null;
    return p && cellAt(t, p) >= 0 ? [{ id: osmRef(el), name: tagsOf(el).name!, lat: p.lat, lon: p.lon }] : [];
  });
  const tops = liftTops(t, elements);
  const huts = elements.flatMap((el) => {
    const p = isHut(tagsOf(el)) ? pointOf(el) : null;
    return p ? [{ name: tagsOf(el).name ?? null, ...p }] : [];
  });
  const starts = { peaks: allPeaks, liftTops: tops, huts, shelters: pointsWhere(elements, (el) => isShelter(tagsOf(el))) };
  const basesOf = (mode: Mode): Base[] =>
    mode === 'split' ? splitBases(carParks(t, elements, s.loops.maxParkElevM), s.bases.mergeM) : liftBases(t, liftsOf(t, elements), pisteLines(elements), s.loops);

  const loops: Loop[] = [];
  const log = {} as ModelResult['log'];
  let splitRuns: Runs | null = null;
  let splitWayOut: Uint8Array | null = null;
  for (const mode of MODES) {
    // a splitboard or dog tour never rides a lift: its runs don't start from lift tops, so lifts can't move them (#424)
    const points = mode === 'split' ? { ...starts, liftTops: [] } : starts;
    const seeds = startCells(t, masks, points, s.starts, s.seed);
    const wayOut = wayOutCells(t, masks, effort, s.wayOut[mode]);
    const runs = runDown({ terrain: t, masks, cover, wayOut, starts: seeds }, s);
    const bases = basesOf(mode);
    const found = findLoops(t, masks, runs.kept, bases, mode, s);
    loops.push(...found);
    log[mode] = { rounds: runs.rounds, kept: runs.kept.length, bases: bases.length, loops: found.length };
    if (mode === 'split') [splitRuns, splitWayOut] = [runs, wayOut];
  }
  // the massif's ways down still take runs from lift tops, split's way out, drawn on their own: their marks never
  // steer split's runs, and they never reach split's loops (#424)
  const liftTopStarts = pointStarts(t, tops, s.starts.perLiftTop, s.starts, s.seed);
  const downRuns =
    splitRuns && splitWayOut && liftTopStarts.length ? joinRuns(splitRuns, runDown({ terrain: t, masks, cover, wayOut: splitWayOut, starts: liftTopStarts }, s)) : splitRuns;
  const down = downRuns ? withTops(downLines(t, downRuns, s.down), downRuns.kept, runTops(t, downRuns, peaks)) : [];
  // each with the terrain's height there: a top is named after the highest in reach (#426)
  const named = (kind: PlaceKind, list: { name: string | null; lat: number; lon: number }[]): NamedPlace[] =>
    list.flatMap((q) => (q.name ? [{ name: q.name, kind, lat: q.lat, lon: q.lon, ele: heightAt(t, q.lon, q.lat) }] : []));
  const settlements = elements.flatMap((el) => {
    const p = el.type === 'node' && isSettlement(tagsOf(el)) ? pointOf(el) : null;
    return p ? [{ name: tagsOf(el).name ?? null, ...p }] : [];
  });
  const places = [...named('peak', peaks), ...named('hut', huts), ...named('lift', tops), ...named('village', settlements)];
  const streams: NamedLine[] = elements.flatMap((el) => {
    const tags = tagsOf(el);
    return el.type === 'way' && isStream(tags) && tags.name && el.geometry?.length ? [{ name: tags.name, line: lineOf(el.geometry) }] : [];
  });
  const routes: NamedRoute[] = elements.filter(isHikingRoute).map((el) => ({ name: tagsOf(el).name ?? null, colour: trailColour(tagsOf(el)), lines: memberLines(el) }));
  return { terrain: t, masks, down, peaks, places, streams, routes, loops: loops.sort((a, b) => b.runs - a.runs), log };
}
