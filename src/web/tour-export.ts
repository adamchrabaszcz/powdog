// A picked tour as something to take on the hill (#339, ADR 0024): its GPX file, and the data of its height profile.
// Pure steps over the file's own features, no I/O: the map script (`tours-map-script.ts`) carries their source and
// runs them in the browser on the loaded file, so a download needs no Worker route. Like the steps in
// `tours-layers.ts`, each stands alone: no helper outside it and no named function inside it (a test checks).

/** One piece of a tour's way, as the file gives it: its part and its [lon, lat, ele] points. */
export interface TourPart {
  part: 'up' | 'down' | 'out';
  coords: number[][];
}

/** What the GPX says besides the way: the tour's title, the file's build date (UTC ISO) and the start and top places. */
export interface TourMeta {
  title: string;
  built: string;
  base?: { name?: string | null; lon: number; lat: number; ele?: number | null } | null;
  top?: { name?: string | null; ele?: number | null } | null;
}

/** The file's own figures for the tour, preferred to what the points give where they exist. */
export interface TourKnown {
  gainM?: number | null;
  lengthM?: number | null;
  steepestDeg?: number | null;
}

/**
 * A tour as GPX 1.1 text: ONE track with ONE segment (Garmin Connect imports that as a Course), its parts joined in
 * riding order, way up, descent, ride-out. Where a part's first point is the previous one's last, it is written once;
 * where they don't meet they are still joined in order. Two waypoints: the start (the base) and the top (the descent's
 * first point). Every text escaped; coordinates to 6 decimals, heights to whole metres; a point without a number
 * for its height has no `<ele>`, a missing part is skipped.
 */
export function tourGpx(parts: TourPart[], meta: TourMeta): string {
  const points: number[][] = [];
  let top: number[] | null = null;
  for (const p of parts) {
    for (const c of p.coords || []) {
      if (typeof c[0] !== 'number' || typeof c[1] !== 'number') continue;
      if (p.part === 'down' && !top) top = c;
      const last = points[points.length - 1];
      if (last && Math.abs(last[0]! - c[0]) < 5e-7 && Math.abs(last[1]! - c[1]) < 5e-7) continue;
      points.push(c);
    }
  }
  const [title, desc, startLabel, peakLabel] = [
    meta.title,
    'Modelled from terrain, not ridden tracks · powdog · built ' + String(meta.built).slice(0, 10),
    meta.base && meta.base.name ? 'Start · ' + meta.base.name : 'Start',
    'Top · ' + (meta.top && meta.top.name ? meta.top.name : meta.top && typeof meta.top.ele === 'number' ? Math.round(meta.top.ele) + ' m' : 'descent'),
  ].map((s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;'));
  const places: [number[], string][] = [];
  if (meta.base) places.push([[meta.base.lon, meta.base.lat, typeof meta.base.ele === 'number' ? meta.base.ele : NaN], startLabel!]);
  if (top) places.push([[top[0]!, top[1]!, meta.top && typeof meta.top.ele === 'number' ? meta.top.ele : (top[2] ?? NaN)], peakLabel!]);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="powdog" xmlns="http://www.topografix.com/GPX/1/1">',
    ...places.map(([c, name]) => '<wpt lat="' + Math.round(c[1]! * 1e6) / 1e6 + '" lon="' + Math.round(c[0]! * 1e6) / 1e6 + '">' + (Number.isFinite(c[2]) ? '<ele>' + Math.round(c[2]!) + '</ele>' : '') + '<name>' + name + '</name></wpt>'),
    '<trk><name>' + title + '</name><desc>' + desc + '</desc><trkseg>',
    ...points.map((c) => '<trkpt lat="' + Math.round(c[1]! * 1e6) / 1e6 + '" lon="' + Math.round(c[0]! * 1e6) / 1e6 + '">' + (typeof c[2] === 'number' ? '<ele>' + Math.round(c[2]) + '</ele>' : '') + '</trkpt>'),
    '</trkseg></trk>',
    '</gpx>',
    '',
  ].join('\n');
}

/**
 * Where the height labels of a profile go, in the drawing's own pixels (`box`, as the script draws it: its width and
 * height, the room kept above the line for the figures, below it and at the sides): the top's height over the peak, the
 * start's just above the start and the end's above the end, only where it differs from the start by more than
 * `minDiffM` (default 20 m). Each is `{ x, y, text }`, `x` the middle of the text (to be drawn `text-anchor: middle`)
 * kept inside the drawing by the text's width at `fontPx`, `y` its baseline `gapPx` (default: one font size) above the
 * point, so it never sits on the line. A start or end label whose text would overlap the top's (the point is the peak or
 * next to it) is left out; a profile of fewer than two points has none.
 */
export function profileLabels(
  points: { km: number; ele: number }[],
  box: { width: number; height: number; top: number; bottom: number; side: number },
  fontPx = 11,
  minDiffM = 20,
  gapPx = fontPx,
) {
  const none = { start: null, top: null, end: null };
  if (points.length < 2) return none;
  const total = points[points.length - 1]!.km || 1;
  const eles = points.map((q) => q.ele);
  const lo = Math.min(...eles);
  const hi = Math.max(...eles);
  const [start, top, end] = [0, eles.indexOf(hi), points.length - 1].map((i) => {
    const q = points[i]!;
    const text = Math.round(q.ele) + ' m';
    const half = (text.length * fontPx * 0.6) / 2;
    const x = Math.min(Math.max(box.side + (q.km / total) * (box.width - 2 * box.side), box.side + half), box.width - box.side - half);
    const y = box.top + (hi > lo ? 1 - (q.ele - lo) / (hi - lo) : 0.5) * (box.height - box.top - box.bottom) - gapPx;
    return { i, label: { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, text } };
  });
  // a start or end label whose text would touch the top's (the peak itself, or a point next to it) is left out
  const [first, last] = [start!, end!].map((s) =>
    s.i === top!.i || (Math.abs(s.label.x - top!.label.x) < ((s.label.text.length + top!.label.text.length) * fontPx * 0.6) / 2 && Math.abs(s.label.y - top!.label.y) < fontPx) ? null : s.label,
  );
  return {
    start: first!,
    top: top!.label,
    end: Math.abs(points[end!.i]!.ele - points[0]!.ele) <= minDiffM ? null : last!,
  };
}

/**
 * A tour's height profile as plain data for drawing: its points (km along the way from its start, height in m, which
 * part) in riding order, distance by haversine, a join point once; the steep stretches (from and to km, `deg` the
 * class reached): the terrain's slope under the line, as the map draws it, not the line's own grade, which is lower.
 * A point is in the highest class of `classes` whose `steep` feature (the file's Polygon or MultiPolygon, its `deg`)
 * it lies inside, holes respected; the line is thinned, so each segment is sampled every `stepM` metres (default 10)
 * and a run of samples in one class is one stretch, from the first sample's km to the last's. And the figures: climb (the rises
 * along the way up), length in km and the steepest class reached. The file's own `gainM`, `lengthM` and `steepestDeg` are preferred to those worked out here,
 * where `known` has them; the steepest is never below the highest band drawn (the file's is the descent's only). Points without a height are left out; a part that's missing adds nothing.
 */
export function tourProfile(
  parts: TourPart[],
  classes: readonly (readonly [number, unknown])[],
  known: TourKnown = {},
  steep: { properties: { deg?: unknown }; geometry: { type: string; coordinates: unknown } }[] = [],
  stepM = 10,
) {
  const points: { km: number; ele: number; part: string }[] = [];
  const stretches: { fromKm: number; toKm: number; deg: number }[] = [];
  const rad = Math.PI / 180;
  let km = 0;
  let gain = 0;
  let prev: { lon: number; lat: number; ele: number } | null = null;
  // The terrain's steep slopes by class (the map's own `steep` features): a ring list per polygon and a box to rule a point out fast.
  const slopes: { deg: number; box: number[]; polys: number[][][][] }[] = [];
  for (const f of steep) {
    const deg = f.properties.deg;
    const polys = (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) as number[][][][];
    if (typeof deg !== 'number' || !classes.some((c) => c[0] === deg) || !Array.isArray(polys)) continue;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const poly of polys) for (const ring of poly) for (const q of ring) box.splice(0, 4, Math.min(box[0]!, q[0]!), Math.min(box[1]!, q[1]!), Math.max(box[2]!, q[0]!), Math.max(box[3]!, q[1]!));
    slopes.push({ deg, box, polys });
  }
  // The class of the line at every sample: the highest class whose polygon it is inside (rings by even-odd, so a hole
  // is not inside). The line is thinned, so its vertices can be far apart: each segment is sampled every `stepM` metres,
  // a band across a gully between two vertices still found. The drawn points stay the vertices.
  let last = 0;
  let steepest = 0;
  for (const p of parts) {
    for (const c of p.coords || []) {
      if (typeof c[0] !== 'number' || typeof c[1] !== 'number' || typeof c[2] !== 'number') continue;
      if (prev && Math.abs(prev.lon - c[0]) < 5e-7 && Math.abs(prev.lat - c[1]) < 5e-7) continue;
      let d = 0;
      if (prev) {
        const a = Math.sin(((c[1] - prev.lat) * rad) / 2) ** 2 + Math.cos(prev.lat * rad) * Math.cos(c[1] * rad) * Math.sin(((c[0] - prev.lon) * rad) / 2) ** 2;
        d = (2 * 6371000 * Math.asin(Math.sqrt(a))) / 1000;
        if (p.part === 'up' && c[2] > prev.ele) gain += c[2] - prev.ele;
      }
      const n = prev && stepM > 0 ? Math.max(1, Math.ceil((d * 1000) / stepM)) : 1;
      for (let k = 1; k <= n; k++) {
        const t = k / n;
        const lon = prev ? prev.lon + (c[0] - prev.lon) * t : c[0];
        const lat = prev ? prev.lat + (c[1] - prev.lat) * t : c[1];
        const at = km + d * t;
        let reached = 0;
        for (const s of slopes) {
          if (s.deg <= reached || lon < s.box[0]! || lon > s.box[2]! || lat < s.box[1]! || lat > s.box[3]!) continue;
          for (const poly of s.polys) {
            let odd = false;
            for (const ring of poly) {
              for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
                const u = ring[i]!;
                const v = ring[j]!;
                if (u[1]! > lat !== v[1]! > lat && lon < ((v[0]! - u[0]!) * (lat - u[1]!)) / (v[1]! - u[1]!) + u[0]!) odd = !odd;
              }
            }
            if (odd) reached = s.deg;
          }
        }
        // runs of consecutive samples in one class are one stretch
        const open = stretches[stretches.length - 1];
        if (reached && open && open.deg === reached && last === reached) open.toKm = at;
        else if (reached) stretches.push({ fromKm: at, toKm: at, deg: reached });
        last = reached;
        steepest = Math.max(steepest, reached);
      }
      km += d;
      points.push({ km: Math.round(km * 1000) / 1000, ele: c[2], part: p.part });
      prev = { lon: c[0], lat: c[1], ele: c[2] };
    }
  }
  const [gainM, lengthM, fileSteepest] = [known.gainM, known.lengthM, known.steepestDeg].map((n, i) => (typeof n === 'number' && Number.isFinite(n) ? n : [gain, km * 1000, steepest][i]!));
  // the file's steepest is the descent's only, the bands cover the whole way: never a figure below a drawn band
  const steepestDeg = Math.max(fileSteepest!, steepest);
  return {
    points,
    steep: stretches.map((s) => ({ fromKm: Math.round(s.fromKm * 1000) / 1000, toKm: Math.round(s.toKm * 1000) / 1000, deg: s.deg })),
    figures: { gainM: Math.round(gainM!), lengthKm: Math.round(lengthM! / 100) / 10, steepestDeg: Math.round(steepestDeg!) },
  };
}
