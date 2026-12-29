import { describe, expect, it } from 'vitest';
import { TOURS_MAP } from './tours-layers.ts';
import { profileLabels, tourGpx, tourProfile, type TourPart } from './tour-export.ts';

// A tour's GPX and height profile (#339): a fixed made-up loop, its way up, descent and ride-out.

const UP: TourPart = { part: 'up', coords: [[19.5, 49.5, 1000.4], [19.501, 49.501, 1100], [19.502, 49.502, 1200.6]] };
// the descent starts where the way up ended
const DOWN: TourPart = { part: 'down', coords: [[19.502, 49.502, 1200.6], [19.503, 49.5015, 1100], [19.504, 49.501, 1000]] };
// the ride-out starts a little off the descent's end
const OUT: TourPart = { part: 'out', coords: [[19.5041, 49.5011, 990], [19.505, 49.5, 950]] };
// a steep polygon (made up) over the descent's last two points only, and the file's steep feature around rings
const RING = [[19.5025, 49.5], [19.50405, 49.5], [19.50405, 49.5017], [19.5025, 49.5017], [19.5025, 49.5]];
const slope = (deg: number, rings: number[][][]) => ({ properties: { deg }, geometry: { type: 'MultiPolygon', coordinates: [rings] } });
const META = {
  title: 'Example Peak N 1200 m',
  built: '2026-12-20T03:00:00.000Z',
  base: { name: 'Example Car Park', lon: 19.5, lat: 49.5, ele: 1000 },
  top: { name: 'Example Peak', ele: 1201 },
};
const classes = TOURS_MAP.steep.classes.map(([deg]) => [deg, ''] as const);
const count = (text: string, part: string) => text.split(part).length - 1;

describe('tourGpx', () => {
  const gpx = tourGpx([UP, DOWN, OUT], META);

  it('is GPX 1.1 with one track of one segment', () => {
    expect(gpx).toContain('<gpx version="1.1" creator="powdog" xmlns="http://www.topografix.com/GPX/1/1">');
    expect(count(gpx, '<trk>')).toBe(1);
    expect(count(gpx, '<trkseg>')).toBe(1);
  });

  it('lists the points in riding order, the join point once, heights in whole metres, coordinates to 6 decimals', () => {
    const points = [...gpx.matchAll(/<trkpt lat="([\d.]+)" lon="([\d.]+)"><ele>(\d+)<\/ele><\/trkpt>/g)].map((m) => [m[2], m[1], m[3]]);
    expect(points).toEqual([
      ['19.5', '49.5', '1000'],
      ['19.501', '49.501', '1100'],
      ['19.502', '49.502', '1201'],
      ['19.503', '49.5015', '1100'],
      ['19.504', '49.501', '1000'],
      // the ride-out doesn't meet the descent's end: still joined in order
      ['19.5041', '49.5011', '990'],
      ['19.505', '49.5', '950'],
    ]);
    expect(tourGpx([{ part: 'up', coords: [[19.123456789, 49.987654321, 5]] }], META)).toContain('<trkpt lat="49.987654" lon="19.123457"><ele>5</ele></trkpt>');
  });

  it('has the start and the top as waypoints, each with a height and a name', () => {
    expect(count(gpx, '<wpt ')).toBe(2);
    expect(gpx).toContain('<wpt lat="49.5" lon="19.5"><ele>1000</ele><name>Start · Example Car Park</name></wpt>');
    expect(gpx).toContain('<wpt lat="49.502" lon="19.502"><ele>1201</ele><name>Top · Example Peak</name></wpt>');
    // waypoints come before the track, as GPX orders them
    expect(gpx.indexOf('<wpt ')).toBeLessThan(gpx.indexOf('<trk>'));
  });

  it('names the track by the loop’s title and says it is modelled, not ridden, with the build date', () => {
    expect(gpx).toContain('<trk><name>Example Peak N 1200 m</name><desc>Modelled from terrain, not ridden tracks · powdog · built 2026-12-20</desc>');
  });

  it('escapes every text', () => {
    const odd = tourGpx([DOWN], { ...META, title: 'Hut & <Peak> "N"', base: { name: "Smith's <Park> & Co", lon: 19.5, lat: 49.5 } });
    expect(odd).toContain('<name>Hut &amp; &lt;Peak&gt; &quot;N&quot;</name>');
    expect(odd).toContain('<name>Start · Smith&apos;s &lt;Park&gt; &amp; Co</name>');
    expect(odd).not.toContain('<Peak>');
  });

  it('is still valid for a loop without a way up or a ride-out, or one with a point missing its height', () => {
    const down = tourGpx([DOWN], META);
    expect(count(down, '<trkpt ')).toBe(3);
    expect(count(down, '<trkseg>')).toBe(1);
    expect(down.indexOf('<name>Top ·')).toBeGreaterThan(-1);
    const bare = tourGpx([{ part: 'down', coords: [[19.5, 49.5], [19.6, 49.6, 900]] }], { title: 'x', built: '2026-12-20T00:00:00Z' });
    expect(bare).toContain('<trkpt lat="49.5" lon="19.5"></trkpt>');
    expect(count(bare, '<wpt ')).toBe(1);
    expect(tourGpx([], { title: 'x', built: '' })).toContain('<trkseg>\n</trkseg>');
  });

  it('stands alone, so the script can carry its source', () => {
    const source = String(tourGpx);
    expect(source).not.toMatch(/\b(const|let|var)\s+\w+\s*=\s*(async\s*)?(function\b|\([^()]*\)\s*=>|\w+\s*=>)/);
    expect(source.slice(source.indexOf('{'))).not.toMatch(/\bfunction\s+\w+\s*\(/);
    const copy = new Function(`return (${source});`)() as typeof tourGpx;
    expect(copy([UP, DOWN, OUT], META)).toBe(gpx);
  });
});

describe('tourProfile', () => {
  const profile = tourProfile([UP, DOWN, OUT], classes);

  it('gives the points in riding order with the distance along the way, the join point once', () => {
    expect(profile.points).toHaveLength(7);
    expect(profile.points.map((p) => p.part)).toEqual(['up', 'up', 'up', 'down', 'down', 'out', 'out']);
    expect(profile.points.map((p) => p.ele)).toEqual([1000.4, 1100, 1200.6, 1100, 1000, 990, 950]);
    expect(profile.points[0]!.km).toBe(0);
    // 0.001° of longitude and latitude at 49.5° is about 71 m and 111 m: 132 m a step
    expect(profile.points[1]!.km).toBeCloseTo(0.132, 2);
    for (let i = 1; i < profile.points.length; i++) expect(profile.points[i]!.km).toBeGreaterThan(profile.points[i - 1]!.km);
  });

  it('marks the steep stretches from the terrain’s slopes under the points, not the line’s own grade', () => {
    const km = profile.points.map((p) => p.km);
    // no steep feature: no stretch, whatever the line does
    expect(profile.steep).toEqual([]);
    // a 35° polygon over the descent's last two points (4th and 5th of the line, the join written once)
    const over = tourProfile([UP, DOWN, OUT], classes, {}, [slope(35, [RING])]);
    // sampled along the segments: it starts in the segment before the 4th point (the polygon's edge) and ends past the 5th
    expect(over.steep).toHaveLength(1);
    expect(over.steep[0]!.deg).toBe(35);
    expect(over.steep[0]!.fromKm).toBeGreaterThan(km[2]!);
    expect(over.steep[0]!.fromKm).toBeLessThanOrEqual(km[3]!);
    expect(over.steep[0]!.toKm).toBeGreaterThanOrEqual(km[4]!);
    expect(over.steep[0]!.toKm).toBeLessThan(km[5]!);
    // the highest class a point is inside: a 30 and a 40 over the same ground give 40
    expect(tourProfile([UP, DOWN, OUT], classes, {}, [slope(40, [RING]), slope(30, [RING])]).steep.map((s) => s.deg)).toEqual([40]);
    // a 30 polygon over the first of them and a 40 over the second: two stretches
    const first = [[19.5025, 49.5], [19.5035, 49.5], [19.5035, 49.5017], [19.5025, 49.5017], [19.5025, 49.5]];
    const second = [[19.5036, 49.5], [19.50405, 49.5], [19.50405, 49.5017], [19.5036, 49.5017], [19.5036, 49.5]];
    expect(tourProfile([UP, DOWN, OUT], classes, {}, [slope(30, [first]), slope(40, [second])]).steep.map((s) => s.deg)).toEqual([30, 40]);
    // a Polygon, as well as a MultiPolygon
    expect(tourProfile([UP, DOWN, OUT], classes, {}, [{ properties: { deg: 35 }, geometry: { type: 'Polygon', coordinates: [RING] } }]).steep).toHaveLength(1);
    // a class the settings don't have, or no points inside: nothing
    expect(tourProfile([UP, DOWN, OUT], classes, {}, [slope(33, [RING])]).steep).toEqual([]);
    expect(tourProfile([UP], classes, {}, [slope(35, [RING])]).steep).toEqual([]);
  });

  it('leaves out a point in a hole of a steep polygon', () => {
    // a hole around the descent's last point (lat 49.501, not the one before at 49.5015)
    const hole = [[19.5038, 49.5008], [19.50402, 49.5008], [19.50402, 49.5012], [19.5038, 49.5012], [19.5038, 49.5008]];
    const km = profile.points.map((p) => p.km);
    const steep = tourProfile([UP, DOWN, OUT], classes, {}, [slope(35, [RING, hole])]).steep;
    expect(steep.length).toBeGreaterThan(0);
    // the steep ground before the hole is found, the point in the hole is in no stretch
    for (const s of steep) expect(s.toKm < km[4]! || s.fromKm > km[4]!).toBe(true);
    expect(steep[0]!.toKm).toBeGreaterThanOrEqual(km[3]!);
  });

  it('finds a short steep band between two far-apart vertices, as a thinned line has them (stepM)', () => {
    // two vertices 1.4 km apart, both outside a 35° polygon that the segment between them crosses
    const far: TourPart = { part: 'down', coords: [[19.5, 49.5, 1500], [19.52, 49.5, 1000]] };
    const band = [[19.509, 49.4995], [19.5105, 49.4995], [19.5105, 49.5005], [19.509, 49.5005], [19.509, 49.4995]];
    const found = tourProfile([far], classes, {}, [slope(35, [band])]);
    const [start, end] = [found.points[0]!.km, found.points[1]!.km];
    expect(found.steep).toHaveLength(1);
    expect(found.steep[0]!.deg).toBe(35);
    expect(found.steep[0]!.fromKm).toBeGreaterThan(start);
    expect(found.steep[0]!.toKm).toBeLessThan(end);
    // the band is 0.0015° of longitude, about 107 m, found to within a step (10 m) at each end
    expect(found.steep[0]!.toKm - found.steep[0]!.fromKm).toBeGreaterThan(0.09);
    expect(found.steep[0]!.toKm - found.steep[0]!.fromKm).toBeLessThan(0.13);
    // a coarser step finds it only if a sample lands inside; the vertices alone (a step longer than the segment) do not
    expect(tourProfile([far], classes, {}, [slope(35, [band])], 5000).steep).toEqual([]);
  });

  it('works the figures out from the points: climb along the way up, length, steepest class', () => {
    expect(profile.figures.gainM).toBe(200);
    expect(profile.figures.steepestDeg).toBe(0);
    expect(tourProfile([UP, DOWN, OUT], classes, {}, [slope(35, [RING])]).figures.steepestDeg).toBe(35);
    expect(profile.figures.lengthKm).toBeCloseTo(profile.points[6]!.km, 0);
  });

  it('prefers the file’s own figures where it has them', () => {
    const own = tourProfile([UP, DOWN, OUT], classes, { gainM: 451, lengthM: 6240, steepestDeg: 38 });
    expect(own.figures).toEqual({ gainM: 451, lengthKm: 6.2, steepestDeg: 38 });
    expect(tourProfile([UP, DOWN, OUT], classes, { gainM: null }).figures.gainM).toBe(200);
  });

  it('never shows a steepest figure below a drawn band: the file’s is the descent’s only', () => {
    expect(tourProfile([UP, DOWN, OUT], classes, { steepestDeg: 28 }, [slope(35, [RING])]).figures.steepestDeg).toBe(35);
    expect(tourProfile([UP, DOWN, OUT], classes, { steepestDeg: 38 }, [slope(35, [RING])]).figures.steepestDeg).toBe(38);
  });

  it('never fails on missing parts, one point, a missing height or missing grades', () => {
    expect(tourProfile([], classes)).toEqual({ points: [], steep: [], figures: { gainM: 0, lengthKm: 0, steepestDeg: 0 } });
    expect(tourProfile([{ part: 'down', coords: [[19.5, 49.5, 1000]] }], classes).points).toHaveLength(1);
    const noEle = tourProfile([{ part: 'down', coords: [[19.5, 49.5], [19.51, 49.5, 900], [19.52, 49.5, 800]] }], classes);
    expect(noEle.points).toHaveLength(2);
    expect(noEle.steep).toEqual([]);
  });

  it('stands alone, so the script can carry its source', () => {
    const source = String(tourProfile);
    expect(source).not.toMatch(/\b(const|let|var)\s+\w+\s*=\s*(async\s*)?(function\b|\([^()]*\)\s*=>|\w+\s*=>)/);
    expect(source.slice(source.indexOf('{'))).not.toMatch(/\bfunction\s+\w+\s*\(/);
    const copy = new Function(`return (${source});`)() as typeof tourProfile;
    expect(copy([UP, DOWN, OUT], classes)).toEqual(profile);
    expect(copy([UP, DOWN, OUT], classes, {}, [slope(35, [RING])])).toEqual(tourProfile([UP, DOWN, OUT], classes, {}, [slope(35, [RING])]));
  });
});

describe('profileLabels (#437)', () => {
  // the drawing's box as the script has it, and a made-up profile: start 800 m, peak 1500 m in the middle, end 900 m
  const box = { width: 320, height: 110, top: 22, bottom: 6, side: 6 };
  const at = (eles: number[]) => eles.map((ele, i) => ({ km: i, ele }));
  const labels = profileLabels(at([800, 1500, 900]), box, 11);

  it('writes the top’s height over the peak, centred on it', () => {
    expect(labels.top!.text).toBe('1500 m');
    // the peak is at the middle of the way: the middle of the drawing
    expect(labels.top!.x).toBe(160);
    // the peak is the top of the line (y = box.top): the text sits above it, by a font size
    expect(labels.top!.y).toBeLessThanOrEqual(box.top - 11);
  });

  it('keeps a label inside the drawing when its point is at the edge', () => {
    const edge = profileLabels(at([1500, 900, 800]), box, 11);
    // the peak is the start here, at the left edge: the text's middle is moved in by half its width (6 chars × 11 px × 0.6 / 2)
    expect(edge.top!.x).toBeCloseTo(box.side + 19.8, 5);
    const right = profileLabels(at([800, 900, 1500]), box, 11);
    expect(right.top!.x).toBeCloseTo(box.width - box.side - 19.8, 5);
  });

  it('writes the start’s height above the start, clear of the line by at least a font size', () => {
    expect(labels.start!.text).toBe('800 m');
    // the start is the lowest point: its y on the line is the box's bottom edge
    const startY = box.height - box.bottom;
    expect(startY - labels.start!.y).toBeGreaterThanOrEqual(11);
  });

  it('writes the end’s height only when it differs from the start by more than 20 m', () => {
    expect(labels.end!.text).toBe('900 m');
    expect(profileLabels(at([800, 1500, 820]), box, 11).end).toBeNull();
    expect(profileLabels(at([800, 1500, 821]), box, 11).end).not.toBeNull();
    expect(profileLabels(at([800, 1500, 780]), box, 11).end).toBeNull();
    expect(profileLabels(at([800, 1500, 900]), box, 11, 150).end).toBeNull();
  });

  it('leaves out a start or end that is the peak, never a second label on the top', () => {
    expect(profileLabels(at([1500, 900, 800]), box, 11).start).toBeNull();
    expect(profileLabels(at([800, 900, 1500]), box, 11).end).toBeNull();
  });

  it('leaves out a start or end label that would overlap the top’s, next to the peak (a lift loop’s stub hike)', () => {
    const script = { width: 320, height: 124, top: 36, bottom: 6, side: 6 };
    const lift = profileLabels([{ km: 0, ele: 1800 }, { km: 0.3, ele: 1850 }, { km: 3, ele: 1300 }, { km: 5, ele: 1200 }], script, 11);
    expect(lift.start).toBeNull();
    expect(lift.top!.text).toBe('1850 m');
    expect(lift.end!.text).toBe('1200 m');
    const mirrored = profileLabels([{ km: 0, ele: 1200 }, { km: 2, ele: 1300 }, { km: 4.7, ele: 1850 }, { km: 5, ele: 1800 }], script, 11);
    expect(mirrored.end).toBeNull();
    expect(mirrored.top!.text).toBe('1850 m');
    expect(mirrored.start!.text).toBe('1200 m');
  });

  it('has none for fewer than two points, and puts a flat line in the middle', () => {
    expect(profileLabels([{ km: 0, ele: 800 }], box, 11)).toEqual({ start: null, top: null, end: null });
    expect(profileLabels([], box, 11).top).toBeNull();
    expect(profileLabels(at([800, 800]), box, 11).top!.text).toBe('800 m');
  });

  it('stands alone, so the script can carry its source', () => {
    const source = String(profileLabels);
    expect(source).not.toMatch(/\b(const|let|var)\s+\w+\s*=\s*(async\s*)?(function\b|\([^()]*\)\s*=>|\w+\s*=>)/);
    expect(source.slice(source.indexOf('{'))).not.toMatch(/\bfunction\s+\w+\s*\(/);
    const copy = new Function(`return (${source});`)() as typeof profileLabels;
    expect(copy(at([800, 1500, 900]), box, 11)).toEqual(labels);
  });
});
