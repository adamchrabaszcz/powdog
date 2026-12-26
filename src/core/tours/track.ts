// A modelled line as the file carries it (#337, decision 4): points every `densifyM` with their height, the
// track's grade at each, then simplified to `simplifyM` (both ends always kept, so no line is lost), the grade
// taken at the kept points; [lon, lat, ele] to 5 decimals and whole metres, the grade to tenths of a degree. No I/O.

import { densify, round1, round5, simplifyIndices } from './geometry.ts';
import { grades } from './grade.ts';
import { type Terrain, heightAt } from './grid.ts';
import type { ToursSettings } from './settings.ts';
import type { LonLatEle } from './types.ts';

/** A line every few metres, with heights and grades: what lengths, facts and pieces are measured on. */
export interface Track {
  points: LonLatEle[];
  grade: number[];
}

export function trackOf(t: Terrain, line: [number, number][], s: ToursSettings['lines']): Track {
  const points = densify(line, s.densifyM).map(([lon, lat]): LonLatEle => [lon, lat, heightAt(t, lon, lat)]);
  return { points, grade: grades(points, s.gradePoints) };
}

export interface FinishedTrack {
  coordinates: LonLatEle[];
  grade: number[];
}

/** Points `from`…`to` of a track (all by default), simplified and rounded, with their grades. */
export function finishTrack(track: Track, tolM: number, from = 0, to = track.points.length - 1): FinishedTrack {
  const part = track.points.slice(from, to + 1);
  const coordinates: LonLatEle[] = [];
  const grade: number[] = [];
  for (const k of simplifyIndices(part, tolM)) {
    const [lon, lat, ele] = part[k]!;
    const p: LonLatEle = [round5(lon), round5(lat), Math.round(ele)];
    const last = coordinates.at(-1);
    // rounding can make two kept points one
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    coordinates.push(p);
    grade.push(round1(track.grade[from + k]!));
  }
  if (coordinates.length === 1 && part.length > 1) {
    const [lon, lat, ele] = part.at(-1)!;
    coordinates.push([round5(lon), round5(lat), Math.round(ele)]);
    grade.push(round1(track.grade[to]!));
  }
  return { coordinates, grade };
}
