// The check a tours file passes before it's written (#337, decision 10), so a broken file never lands: the header
// whole, only known layers, each with its source and the right geometry, every coordinate a real place, and on the
// modelled tracks a height per point and a grade per point, and each loop's name (#384). By hand, not with a schema
// library: ajv stays out of the core (it's a dev dependency, as `spot-check.ts` notes). No I/O.

import { TOURS_LAYERS, TRACK_LAYERS, type ToursLayer } from './tours-file.ts';

const GEOMETRY: Record<ToursLayer, string[]> = {
  base: ['Point'],
  'loop-main': ['LineString'],
  'loop-out': ['LineString'],
  'loop-up': ['LineString'],
  down: ['LineString'],
  steep: ['MultiPolygon'],
  lift: ['LineString'],
  piste: ['LineString'],
  skitour: ['LineString'],
  trail: ['LineString', 'MultiLineString'],
  peak: ['Point'],
  hut: ['Point'],
  'park-zone': ['MultiPolygon'],
};

/** Metres above sea level a height may have: below the Dead Sea's shore is a reading error. */
const ELE_RANGE = [-500, 9000] as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const isUtc = (v: unknown) => isText(v) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/.test(v) && !Number.isNaN(Date.parse(v));

/** What's wrong with a position, or null: [lon, lat] (and a height when `withEle`). */
function positionProblem(p: unknown, withEle: boolean): string | null {
  if (!Array.isArray(p) || p.length !== (withEle ? 3 : 2)) return `a position must be [lon, lat${withEle ? ', ele' : ''}]`;
  if (!p.every((v) => typeof v === 'number' && Number.isFinite(v))) return 'a coordinate is not a number';
  const [lon, lat, ele] = p as number[];
  if (lon! < -180 || lon! > 180 || lat! < -90 || lat! > 90) return `coordinate out of range: ${lon}, ${lat}`;
  if (withEle && (ele! < ELE_RANGE[0] || ele! > ELE_RANGE[1])) return `height out of range: ${ele}`;
  return null;
}

function lineProblem(coords: unknown, withEle: boolean): string | null {
  if (!Array.isArray(coords) || coords.length < 2) return 'a line needs at least two positions';
  for (const p of coords) {
    const why = positionProblem(p, withEle);
    if (why) return why;
  }
  return null;
}

function ringProblem(ring: unknown): string | null {
  if (!Array.isArray(ring) || ring.length < 4) return 'a ring needs at least four positions';
  const why = lineProblem(ring, false);
  if (why) return why;
  const [a, b] = [ring[0] as number[], ring.at(-1) as number[]];
  return a[0] === b[0] && a[1] === b[1] ? null : 'a ring must end where it starts';
}

function geometryProblem(layer: ToursLayer, g: unknown): string | null {
  if (!isObject(g) || typeof g.type !== 'string') return 'no geometry';
  if (!GEOMETRY[layer].includes(g.type)) return `${layer} can't be a ${g.type}`;
  const c = g.coordinates;
  const withEle = TRACK_LAYERS.includes(layer);
  switch (g.type) {
    case 'Point':
      return positionProblem(c, false);
    case 'LineString':
      return lineProblem(c, withEle);
    case 'MultiLineString':
      if (!Array.isArray(c) || !c.length) return 'no lines';
      return c.map((l) => lineProblem(l, false)).find(Boolean) ?? null;
    case 'MultiPolygon':
      // a steep class with no steep cell is an empty MultiPolygon: nothing hidden, nothing to draw
      if (!Array.isArray(c)) return 'no polygons';
      for (const poly of c) {
        if (!Array.isArray(poly) || !poly.length) return 'a polygon needs its outer ring';
        const why = poly.map(ringProblem).find(Boolean);
        if (why) return why;
      }
      return null;
    default:
      return `unknown geometry ${g.type}`;
  }
}

/** A track's grades: one per point, each an angle 0–90°. */
function gradeProblem(grade: unknown, points: number): string | null {
  if (!Array.isArray(grade)) return 'no grade array';
  if (grade.length !== points) return `grade has ${grade.length} values for ${points} points`;
  if (!grade.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 90)) return 'a grade is not an angle of 0–90°';
  return null;
}

/** What's wrong with the box the file was built on (#346), or null: four numbers, west of east and south of north. */
function boxProblem(box: unknown): string | null {
  if (!isObject(box)) return 'missing';
  const sides = ['w', 's', 'e', 'n'].map((k) => box[k]);
  if (!sides.every((v) => typeof v === 'number' && Number.isFinite(v))) return 'needs four numbers: w, s, e, n';
  const [w, s, e, n] = sides as number[];
  if (!(w! < e!) || !(s! < n!)) return 'must have w < e and s < n';
  return null;
}

function metaProblems(meta: unknown): string[] {
  if (!isObject(meta)) return ['no meta'];
  const out: string[] = [];
  for (const key of ['spot', 'method', 'settingsHash', 'attribution', 'modelled']) if (!isText(meta[key])) out.push(`meta.${key} missing`);
  for (const key of ['built', 'osmDate']) if (!isUtc(meta[key])) out.push(`meta.${key} is not a UTC time`);
  if (!Array.isArray(meta.sources) || !meta.sources.length || !meta.sources.every((x) => isObject(x) && isText(x.name) && isText(x.credit))) out.push('meta.sources missing');
  const why = boxProblem(meta.box);
  if (why) out.push(`meta.box ${why}`);
  return out;
}

/** Everything wrong with a tours file, each a line; empty when it may be written. */
export function validateToursFile(file: unknown): string[] {
  if (!isObject(file) || file.type !== 'FeatureCollection') return ['not a FeatureCollection'];
  const problems = metaProblems(file.meta);
  if (!Array.isArray(file.features)) return [...problems, 'no features'];
  file.features.forEach((f, k) => {
    const at = `feature ${k}`;
    if (!isObject(f) || f.type !== 'Feature' || !isObject(f.properties)) {
      problems.push(`${at}: not a feature`);
      return;
    }
    const layer = f.properties.layer;
    if (typeof layer !== 'string' || !(TOURS_LAYERS as readonly string[]).includes(layer)) {
      problems.push(`${at}: unknown layer ${String(layer)}`);
      return;
    }
    const l = layer as ToursLayer;
    if (!isText(f.properties.source)) problems.push(`${at} (${l}): no source`);
    const why = geometryProblem(l, f.geometry);
    if (why) {
      problems.push(`${at} (${l}): ${why}`);
      return;
    }
    if (TRACK_LAYERS.includes(l)) {
      const g = gradeProblem(f.properties.grade, ((f.geometry as Record<string, unknown>).coordinates as unknown[]).length);
      if (g) problems.push(`${at} (${l}): ${g}`);
    }
    // a loop's name (#384): files are checked as they're built, so every new one has it (the page falls back without)
    if (l === 'loop-main' && !isText(f.properties.name)) problems.push(`${at} (${l}): no name`);
  });
  return problems;
}
