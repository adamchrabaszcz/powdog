import { describe, expect, it } from 'vitest';
import { TOURS_MAP } from './tours-layers.ts';
import { tourGpx, tourProfile, type TourPart } from './tour-export.ts';

// A tour's GPX and height profile (#339): a fixed made-up loop, its way up, descent and ride-out.

const UP: TourPart = { part: 'up', coords: [[19.5, 49.5, 1000.4], [19.501, 49.501, 1100], [19.502, 49.502, 1200.6]], grade: [10, 10, 10] };
// the descent starts where the way up ended
const DOWN: TourPart = { part: 'down', coords: [[19.502, 49.502, 1200.6], [19.503, 49.5015, 1100], [19.504, 49.501, 1000]], grade: [32, 32, 41] };
// the ride-out starts a little off the descent's end
const OUT: TourPart = { part: 'out', coords: [[19.5041, 49.5011, 990], [19.505, 49.5, 950]], grade: [3, 3] };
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

  it('marks the steep stretches by the class reached: 32° is a 30, 41° a 40, neighbours of a class one stretch', () => {
    // the descent's two segments: (32+32)/2 = 32 and (32+41)/2 = 36.5, the way up and the ride-out under 30
    expect(profile.steep.map((s) => s.deg)).toEqual([30, 35]);
    // the descent's first point is the way up's last (the join, written once), then two more
    const km = profile.points.map((p) => p.km);
    expect(profile.steep[0]!.fromKm).toBeCloseTo(km[2]!, 3);
    expect(profile.steep[0]!.toKm).toBeCloseTo(km[3]!, 3);
    expect(profile.steep[1]!.toKm).toBeCloseTo(km[4]!, 3);
    const flat = tourProfile([{ part: 'down', coords: [[19.5, 49.5, 1100], [19.501, 49.5, 1000], [19.502, 49.5, 900]], grade: [41, 41, 41] }], classes);
    expect(flat.steep).toHaveLength(1);
    expect(flat.steep[0]!.deg).toBe(40);
    const mild = tourProfile([{ part: 'down', coords: [[19.5, 49.5, 1100], [19.501, 49.5, 1000]], grade: [32, 32] }], classes);
    expect(mild.steep.map((s) => s.deg)).toEqual([30]);
    expect(mild.steep[0]!.fromKm).toBe(0);
    expect(tourProfile([UP], classes).steep).toEqual([]);
  });

  it('works the figures out from the points: climb along the way up, length, steepest', () => {
    expect(profile.figures.gainM).toBe(200);
    expect(profile.figures.steepestDeg).toBe(37);
    expect(profile.figures.lengthKm).toBeCloseTo(profile.points[6]!.km, 0);
  });

  it('prefers the file’s own figures where it has them', () => {
    const own = tourProfile([UP, DOWN, OUT], classes, { gainM: 451, lengthM: 6240, steepestDeg: 38 });
    expect(own.figures).toEqual({ gainM: 451, lengthKm: 6.2, steepestDeg: 38 });
    expect(tourProfile([UP, DOWN, OUT], classes, { gainM: null }).figures.gainM).toBe(200);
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
  });
});
