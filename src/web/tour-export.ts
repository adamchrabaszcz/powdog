// A picked tour as something to take on the hill (#339, ADR 0024): its GPX file, and the data of its height profile.
// Pure steps over the file's own features, no I/O: the map script (`tours-map-script.ts`) carries their source and
// runs them in the browser on the loaded file, so a download needs no Worker route. Like the steps in
// `tours-layers.ts`, each stands alone: no helper outside it and no named function inside it (a test checks).

/** One piece of a tour's way, as the file gives it: its part, its [lon, lat, ele] points and its grade (°) per point. */
export interface TourPart {
  part: 'up' | 'down' | 'out';
  coords: number[][];
  grade?: number[] | null;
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
 * A tour's height profile as plain data for drawing: its points (km along the way from its start, height in m, which
 * part) in riding order, distance by haversine, a join point once; the steep stretches (from and to km, `deg` the
 * class reached: the highest of `classes`' degrees a segment's grade, the mean of its two points', is at or over;
 * neighbours of one class are one stretch); and the figures: climb (the rises along the way up), length in km and
 * the steepest grade. The file's own `gainM`, `lengthM` and `steepestDeg` are preferred to those worked out here,
 * where `known` has them. Points without a height are left out; a part that's missing adds nothing.
 */
export function tourProfile(parts: TourPart[], classes: readonly (readonly [number, unknown])[], known: TourKnown = {}) {
  const points: { km: number; ele: number; part: string }[] = [];
  const stretches: { fromKm: number; toKm: number; deg: number }[] = [];
  const rad = Math.PI / 180;
  let km = 0;
  let gain = 0;
  let steepest = 0;
  let prev: { lon: number; lat: number; ele: number; grade: number | null } | null = null;
  for (const p of parts) {
    const coords = p.coords || [];
    for (let k = 0; k < coords.length; k++) {
      const c = coords[k]!;
      if (typeof c[0] !== 'number' || typeof c[1] !== 'number' || typeof c[2] !== 'number') continue;
      const g = p.grade && typeof p.grade[k] === 'number' ? p.grade[k]! : null;
      // a join point once: the next part's grade is the one that goes on from it
      if (prev && Math.abs(prev.lon - c[0]) < 5e-7 && Math.abs(prev.lat - c[1]) < 5e-7) {
        prev = { lon: prev.lon, lat: prev.lat, ele: prev.ele, grade: g ?? prev.grade };
        continue;
      }
      if (prev) {
        const a = Math.sin(((c[1] - prev.lat) * rad) / 2) ** 2 + Math.cos(prev.lat * rad) * Math.cos(c[1] * rad) * Math.sin(((c[0] - prev.lon) * rad) / 2) ** 2;
        const from = km;
        km += 2 * 6371000 * Math.asin(Math.sqrt(a)) / 1000;
        if (p.part === 'up' && c[2] > prev.ele) gain += c[2] - prev.ele;
        const seg = prev.grade !== null && g !== null ? (prev.grade + g) / 2 : (g ?? prev.grade);
        if (seg !== null) {
          steepest = Math.max(steepest, seg);
          let reached = 0;
          for (const [deg] of classes) if (seg >= deg) reached = Math.max(reached, deg);
          const open = stretches[stretches.length - 1];
          if (reached && open && open.deg === reached && open.toKm === from) open.toKm = km;
          else if (reached) stretches.push({ fromKm: from, toKm: km, deg: reached });
        }
      }
      points.push({ km: Math.round(km * 1000) / 1000, ele: c[2], part: p.part });
      prev = { lon: c[0], lat: c[1], ele: c[2], grade: g };
    }
  }
  const [gainM, lengthM, steepestDeg] = [known.gainM, known.lengthM, known.steepestDeg].map((n, i) => (typeof n === 'number' && Number.isFinite(n) ? n : [gain, km * 1000, steepest][i]!));
  return {
    points,
    steep: stretches.map((s) => ({ fromKm: Math.round(s.fromKm * 1000) / 1000, toKm: Math.round(s.toKm * 1000) / 1000, deg: s.deg })),
    figures: { gainM: Math.round(gainM!), lengthKm: Math.round(lengthM! / 100) / 10, steepestDeg: Math.round(steepestDeg!) },
  };
}
