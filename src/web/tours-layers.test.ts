import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOURS_LAYERS } from '../core/tours/tours-file.ts';
import { MAPLIBRE, MODELLED_LOOP, PIN_IMAGE, TOURS_MAP, pinSvg, TOURS_SWITCHES, climbShown, descentPieces, edgeVeil, faceLines, layersRead, loopFilter, pinGroups, toursLayers, toursMapConfig, toursUrl, toursViews, viewFor } from './tours-layers.ts';

// The tours map's layers (#338): built from the settings, checked against a small made-up tours file.

/** A made-up file: one split loop (a three-point descent, a ride-out, a way up beside it), its base, two ways down. */
const FILE = {
  type: 'FeatureCollection',
  meta: { spot: 'praded' },
  features: [
    { type: 'Feature', properties: { layer: 'base', id: 0, mode: 'split' }, geometry: { type: 'Point', coordinates: [17.24, 50.08] } },
    {
      type: 'Feature',
      properties: { layer: 'loop-main', loop: 0, base: 0, mode: 'split', grade: [10, 20, 30], runs: 40 },
      geometry: {
        type: 'LineString',
        coordinates: [
          [17.23, 50.1, 1400],
          [17.235, 50.095, 1300],
          [17.24, 50.09, 1150],
        ],
      },
    },
    { type: 'Feature', properties: { layer: 'loop-out', loop: 0, base: 0, grade: [2, 1] }, geometry: { type: 'LineString', coordinates: [[17.24, 50.09], [17.24, 50.08]] } },
    { type: 'Feature', properties: { layer: 'loop-up', loop: 0, base: 0, beside: true, grade: [5, 6] }, geometry: { type: 'LineString', coordinates: [[17.24, 50.08], [17.23, 50.1]] } },
    // ~70 m east of the descent's middle: on its face
    { type: 'Feature', properties: { layer: 'down', runs: 20 }, geometry: { type: 'LineString', coordinates: [[17.236, 50.0952], [17.237, 50.094]] } },
    // ~3 km away: not
    { type: 'Feature', properties: { layer: 'down', runs: 20 }, geometry: { type: 'LineString', coordinates: [[17.28, 50.095], [17.281, 50.094]] } },
  ],
};

describe('toursLayers', () => {
  const layers = toursLayers();

  it('prefixes every id with pd-, once each, so none clashes with a base style’s', () => {
    const ids = layers.map((l) => l.spec.id);
    expect(ids.every((id) => id.startsWith('pd-'))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('reads only the file’s own layer names, and draws every one: the descent from the picked loop’s pieces', () => {
    const read = layersRead(layers);
    for (const name of read) expect(TOURS_LAYERS, name).toContain(name);
    // The file's base features aren't drawn: the pins come from `pinGroups`, in their own source.
    expect([...read, 'base', 'loop-main'].sort()).toEqual([...TOURS_LAYERS].sort());
    const descent = layers.find((l) => l.spec.id === 'pd-descent')!;
    expect(descent.spec.source).toBe('pd-pick');
    expect(layers.filter((l) => l.spec.source === 'pd-pins').map((l) => l.spec.id)).toEqual(['pd-base', 'pd-base-count']);
    // the fade at the model's edge has its own source, filled from the file's box (#346)
    expect(layers.find((l) => l.spec.id === 'pd-veil')!.spec.source).toBe('pd-veil');
    expect(layers.filter((l) => !['pd-descent', 'pd-base', 'pd-base-count', 'pd-veil'].includes(l.spec.id)).every((l) => l.spec.source === 'pd-tours')).toBe(true);
  });

  it('shows the number of loops only on a pin with more than one', () => {
    const count = layers.find((l) => l.spec.id === 'pd-base-count')!;
    expect(count.spec.filter).toEqual(['>', ['get', 'count'], 1]);
    expect(count.spec.layout!['text-field']).toEqual(['to-string', ['get', 'count']]);
    expect(count.text).toBe(true);
    expect(count.loopKey).toBe('loops');
  });

  it('filters each layer by the file’s `layer`, and a picked loop’s lines and base by its number', () => {
    const up = layers.find((l) => l.spec.id === 'pd-up')!;
    expect(up.spec.filter).toEqual(['==', ['get', 'layer'], 'loop-up']);
    expect(up.loopKey).toBe('loop');
    expect(loopFilter(up.spec.filter, 'loop', 3)).toEqual(['all', ['==', ['get', 'layer'], 'loop-up'], ['==', ['get', 'loop'], 3]]);
    expect(loopFilter(up.spec.filter, 'loop', null)).toBe(up.spec.filter);
    // a pin's loops are a list: it shows when any of the picked (or chosen) loops is in it
    expect(layers.find((l) => l.spec.id === 'pd-base')!.loopKey).toBe('loops');
    expect(loopFilter(['has', 'loops'], 'loops', [4, 2])).toEqual(['all', ['has', 'loops'], ['any', ['in', 4, ['get', 'loops']], ['in', 2, ['get', 'loops']]]]);
    expect(loopFilter(['has', 'loops'], 'loops', 2)).toEqual(['all', ['has', 'loops'], ['any', ['in', 2, ['get', 'loops']]]]);
    // a set of loops on a line layer
    expect(loopFilter(up.spec.filter, 'loop', [1, 3])).toEqual(['all', ['==', ['get', 'layer'], 'loop-up'], ['in', ['get', 'loop'], ['literal', [1, 3]]]]);
    // Only with a loop picked: its ride-out, its descent, its options on the face.
    expect(layers.filter((l) => l.picked || l.face).map((l) => l.spec.id)).toEqual(['pd-face', 'pd-out', 'pd-descent']);
  });

  it('never puts park zones or steep slopes behind a switch; every other layer is behind one of the sheet’s', () => {
    for (const id of ['pd-steep', 'pd-steep-30', 'pd-zone', 'pd-zone-edge']) expect(layers.find((l) => l.spec.id === id)!.group, id).toBeUndefined();
    const switches = new Set(TOURS_SWITCHES.map((s) => s.id));
    for (const l of layers) if (l.group) expect(switches, l.spec.id).toContain(l.group);
    expect(TOURS_SWITCHES.filter((s) => s.on).map((s) => s.id)).toEqual(['heat', 'lifts', 'places']);
  });

  it('draws marked hiking routes in their own colour, side by side, above the grey trails and under the loop', () => {
    const find = (id: string) => layers.find((l) => l.spec.id === id)!;
    const ids = layers.map((l) => l.spec.id);
    const hiking = find('pd-hiking');
    expect(hiking.spec.type).toBe('line');
    expect(hiking.group).toBe('routes');
    expect(find('pd-hiking-edge').group).toBe('routes');
    expect(find('pd-trail').group).toBe('routes');
    // only hiking routes with a colour; the colour is the feature's own
    expect(JSON.stringify(hiking.spec.filter)).toContain('"hiking"');
    expect(JSON.stringify(hiking.spec.filter)).toContain('["get","colour"]');
    expect(hiking.spec.paint!['line-color']).toEqual(['get', 'colour']);
    // the grey trails leave exactly those out: paths, tracks and hiking without a colour stay
    expect(find('pd-trail').spec.filter).toEqual(['all', ['==', ['get', 'layer'], 'trail'], ['!', hiking.spec.filter]]);
    // each colour its own offset, the edge following the line
    const offset = hiking.spec.paint!['line-offset'] as unknown[];
    expect(offset[0]).toBe('match');
    expect(new Set(offset.filter((v, i) => i > 1 && i % 2 === 1 && i < offset.length - 1)).size).toBeGreaterThan(1);
    expect(find('pd-hiking-edge').spec.paint!['line-offset']).toEqual(offset);
    expect(find('pd-hiking-edge').spec.paint!['line-width']).toBeGreaterThan(hiking.spec.paint!['line-width'] as number);
    // order: trails, the edge, the colour, then the loop's lines
    expect(ids.indexOf('pd-trail')).toBeLessThan(ids.indexOf('pd-hiking-edge'));
    expect(ids.indexOf('pd-hiking-edge')).toBeLessThan(ids.indexOf('pd-hiking'));
    for (const loop of ['pd-out', 'pd-up', 'pd-descent']) expect(ids.indexOf('pd-hiking')).toBeLessThan(ids.indexOf(loop));
  });

  it('draws 30° as an outline only, always, and fills from 35° (#346)', () => {
    const find = (id: string) => layers.find((l) => l.spec.id === id)!;
    const outline = find('pd-steep-30');
    expect(outline.spec.type).toBe('line');
    expect(outline.spec.filter).toEqual(['all', ['==', ['get', 'layer'], 'steep'], ['==', ['to-number', ['get', 'deg'], 0], 30]]);
    expect(outline.spec.paint!['line-color']).toBe(TOURS_MAP.steep.classes.find(([deg]) => deg === 30)![1]);
    expect(outline.spec.paint!['line-width']).toEqual(['interpolate', ['linear'], ['zoom'], ...TOURS_MAP.steep.outline.widthPx.flat()]);
    expect(outline.group).toBeUndefined();
    // no hatch, no fill: a line
    expect(JSON.stringify(outline.spec.paint)).not.toContain('pattern');
    const fill = find('pd-steep').spec.paint!['fill-color'] as unknown[];
    expect(fill.slice(3).filter((v) => typeof v === 'number')).toEqual([35, 40]);
    // the width is a setting
    const wider = toursLayers({ ...TOURS_MAP, steep: { ...TOURS_MAP.steep, outline: { ...TOURS_MAP.steep.outline, widthPx: [[10, 3]] } } });
    expect(wider.find((l) => l.spec.id === 'pd-steep-30')!.spec.paint!['line-width']).toEqual(['interpolate', ['linear'], ['zoom'], 10, 3]);
  });

  it('fades the model’s edge over the heat and steep slopes, under the zones, the routes, the loop, the pins and names (#346)', () => {
    const ids = layers.map((l) => l.spec.id);
    const veil = layers.find((l) => l.spec.id === 'pd-veil')!;
    expect(veil.spec.type).toBe('fill');
    expect(veil.group).toBeUndefined();
    expect(veil.picked).toBeUndefined();
    for (const below of ['pd-heat', 'pd-face', 'pd-down', 'pd-steep', 'pd-steep-30']) expect(ids.indexOf(below), below).toBeLessThan(ids.indexOf('pd-veil'));
    for (const above of ['pd-zone', 'pd-zone-edge', 'pd-trail', 'pd-hiking', 'pd-lift', 'pd-out', 'pd-up', 'pd-descent', 'pd-base', 'pd-base-count', 'pd-peak', 'pd-hut']) expect(ids.indexOf(above), above).toBeGreaterThan(ids.indexOf('pd-veil'));
    expect(veil.spec.paint).toMatchObject({ 'fill-color': TOURS_MAP.edge.colour, 'fill-opacity': ['get', 'opacity'] });
  });

  it('takes its colours, widths and zooms from the settings', () => {
    const paint = (ls: ReturnType<typeof toursLayers>, id: string) => ls.find((l) => l.spec.id === id)!.spec.paint!;
    expect(paint(layers, 'pd-descent')['line-color']).toEqual(['interpolate', ['linear'], ['get', 'grade'], 0, '#45a87c', 8, '#1f9467', 15, '#00804f', 22, '#00613d', 28, '#003f28']);
    expect(paint(layers, 'pd-descent')['line-width']).toBe(4);
    expect(paint(layers, 'pd-out')['line-color']).toBe('#86c9a8');
    expect(paint(layers, 'pd-up')['line-offset']).toEqual(['case', ['==', ['get', 'beside'], true], 4, 0]);
    // 35° and 40° filled; 30° is the outline's (#346)
    expect(paint(layers, 'pd-steep')['fill-color']).toEqual(['step', ['to-number', ['get', 'deg'], 0], 'rgba(0,0,0,0)', 35, '#f97316', 40, '#d13a2a']);
    // The heat: (log2(runs) ÷ 11)^3, fading in from transparent.
    expect(paint(layers, 'pd-heat')['heatmap-weight']).toEqual(['^', ['/', ['log2', ['max', 1, ['to-number', ['get', 'runs'], 1]]], 11], 3]);
    expect(paint(layers, 'pd-heat')['heatmap-color']).toEqual(['interpolate', ['linear'], ['heatmap-density'], 0, 'rgba(0,128,79,0)', 0.1, 'rgba(0,128,79,0.08)', 0.3, 'rgba(0,128,79,0.25)', 0.6, 'rgba(0,128,79,0.5)', 1, 'rgba(0,128,79,0.75)']);
    expect(layers.find((l) => l.spec.id === 'pd-base')!.spec.layout!['icon-size']).toEqual(['interpolate', ['linear'], ['zoom'], 11, 0.6, 14, 1]);
    // Other settings, other colours: nothing hard-coded.
    const other = toursLayers({ ...TOURS_MAP, rideOut: { colour: '#123456', widthPx: 2 }, heat: { ...TOURS_MAP.heat, rgb: '1,2,3', weightPower: 2 } });
    expect(paint(other, 'pd-out')).toEqual({ 'line-color': '#123456', 'line-width': 2 });
    expect(paint(other, 'pd-heat')['heatmap-weight']).toEqual(['^', ['/', ['log2', ['max', 1, ['to-number', ['get', 'runs'], 1]]], 11], 2]);
    expect(JSON.stringify(paint(other, 'pd-heat')['heatmap-color'])).toContain('rgba(1,2,3,0.75)');
  });
});

describe('toursMapConfig', () => {
  const config = toursMapConfig('praded', { feed: 'CZ', region: 'CZ-06' });

  it('draws the file from its address unsimplified, its features numbered for the face’s filter', () => {
    expect(config.url).toBe('/app/tours/praded.json');
    expect(toursUrl('a b')).toBe('/app/tours/a%20b.json');
    expect(config.sources['pd-tours']).toEqual({ type: 'geojson', data: '/app/tours/praded.json', tolerance: 0, generateId: true });
    expect(config.sources['pd-pick']).toMatchObject({ type: 'geojson', tolerance: 0 });
    expect(config.sources['pd-dem']).toMatchObject({ type: 'raster-dem', encoding: 'terrarium', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'] });
    expect(config.maplibre).toEqual(MAPLIBRE);
    expect(config.avalanche).toEqual({ feed: 'CZ', region: 'CZ-06' });
    expect(config.faceWithinM).toBe(150);
    expect(config.modelled).toBe(MODELLED_LOOP);
    expect(Object.keys(config.sources).every((id) => id.startsWith('pd-'))).toBe(true);
  });

  it('has four views: Simple first, on the toned vector base; Topo, OpenTopoMap’s tiles credited; 3D, Simple on the terrain; 3D topo, Topo’s tiles on the terrain (#380)', () => {
    const views = toursViews();
    expect(Object.entries(views).map(([id, v]) => [id, v.label])).toEqual([['simple', 'Simple'], ['topo', 'Topo'], ['3d', '3D'], ['3d-topo', '3D topo']]);
    expect(views['3d-topo']).toMatchObject({ style: views.topo.style, neutral: false, hillshade: null, terrain: true });
    expect(JSON.stringify(views['3d-topo'].style)).toContain('"maxzoom":17');
    expect(JSON.stringify(views['3d-topo'].style)).toContain('© OpenTopoMap (CC-BY-SA)');
    expect(views.simple).toMatchObject({ style: 'https://tiles.openfreemap.org/styles/liberty', neutral: true, terrain: false });
    expect(views['3d']).toMatchObject({ style: views.simple.style, neutral: true, terrain: true });
    expect(JSON.stringify(views.topo.style)).toContain('https://a.tile.opentopomap.org/{z}/{x}/{y}.png');
    expect(JSON.stringify(views.topo.style)).toContain('© OpenTopoMap (CC-BY-SA)');
  });

  it('pins a lift loop’s bottom station with an L and a split loop’s car park with a P (#369)', () => {
    const base = toursLayers().find((l) => l.spec.id === 'pd-base')!.spec.layout!['icon-image'];
    expect(base).toEqual(['match', ['get', 'mode'], 'lift', PIN_IMAGE.lift, PIN_IMAGE.split]);
    // the page carries both images, each with its own letter
    expect(Object.keys(config.pins).sort()).toEqual([PIN_IMAGE.lift, PIN_IMAGE.split].sort());
    expect(config.pins[PIN_IMAGE.split]).toBe(pinSvg('split'));
    expect(config.pins[PIN_IMAGE.lift]).toBe(pinSvg('lift'));
    expect(pinSvg('lift')).not.toBe(pinSvg('split'));
  });
});

describe('pinGroups', () => {
  const base = (id: number, mode: string, at: number[], name: string | null) => ({ properties: { layer: 'base', id, mode, name }, geometry: { coordinates: at } });
  const main = (loop: number, runs: number) => ({ properties: { layer: 'loop-main', loop, runs }, geometry: { coordinates: [[0, 0]] } });

  it('gives one group per place: a single loop is a group of one', () => {
    expect(pinGroups([base(0, 'split', [17.24, 50.08], 'Car park'), main(0, 40)])).toEqual([{ lon: 17.24, lat: 50.08, mode: 'split', name: 'Car park', loops: [0] }]);
    expect(pinGroups([])).toEqual([]);
  });

  it('groups bases at the same point to 5 decimals and the same mode, loop ids busiest first, named by the busiest', () => {
    const groups = pinGroups([
      base(0, 'split', [17.24, 50.08], 'Quiet name'),
      base(1, 'split', [17.240001, 50.080002], 'Busy name'),
      base(2, 'split', [17.24, 50.08], null),
      main(0, 10),
      main(1, 90),
      main(2, 50),
    ]);
    expect(groups).toEqual([{ lon: 17.24, lat: 50.08, mode: 'split', name: 'Busy name', loops: [1, 2, 0] }]);
  });

  it('keeps another mode, or another point, apart: a lift station at a car park is its own pin', () => {
    const groups = pinGroups([
      base(0, 'split', [17.24, 50.08], 'Car park'),
      base(1, 'lift', [17.24, 50.08], 'Station'),
      base(2, 'split', [17.2405, 50.08], 'Next door'),
      main(0, 5),
      main(1, 6),
      main(2, 7),
    ]);
    expect(groups.map((g) => [g.mode, g.loops])).toEqual([['split', [0]], ['lift', [1]], ['split', [2]]]);
  });

  it('puts a loop without a main line last, and keeps the file’s order on a tie', () => {
    const groups = pinGroups([base(0, 'split', [1, 2], 'A'), base(1, 'split', [1, 2], 'B'), base(2, 'split', [1, 2], 'C'), main(1, 7), main(2, 7)]);
    expect(groups[0]!.loops).toEqual([1, 2, 0]);
  });
});

describe('the steps the map script runs on a picked loop', () => {
  const main = FILE.features[1]!;

  it('splits a descent into a piece per segment, each its mean grade; a two-point descent is one piece', () => {
    const pieces = descentPieces(main.geometry.coordinates as number[][], [10, 20, 30]);
    expect(pieces.features.map((f) => [f.properties.grade, f.geometry.coordinates])).toEqual([
      [15, [[17.23, 50.1], [17.235, 50.095]]],
      [25, [[17.235, 50.095], [17.24, 50.09]]],
    ]);
    expect(descentPieces([[0, 0], [1, 1]], [4, 5]).features).toHaveLength(1);
    expect(descentPieces([[0, 0]], [4]).features).toEqual([]);
  });

  it('finds the ways down within the setting’s metres of the descent, by their place in the file', () => {
    expect(faceLines(FILE.features, main.geometry.coordinates as number[][], 150, 'down')).toEqual([4]);
    expect(faceLines(FILE.features, main.geometry.coordinates as number[][], 10, 'down')).toEqual([]);
    expect(faceLines(FILE.features, [], 150, 'down')).toEqual([]);
  });

  it('shows a lift loop’s ↑ only from the setting’s metres of hiking above the top station; a split loop’s always', () => {
    const min = TOURS_MAP.liftHikeMinM;
    expect(min).toBe(20);
    expect(toursMapConfig('praded', null).liftHikeMinM).toBe(min);
    expect(climbShown('lift', -12, min)).toBeNull();
    expect(climbShown('lift', 1, min)).toBeNull();
    expect(climbShown('lift', 19, min)).toBeNull();
    expect(climbShown('lift', 20, min)).toBe(20);
    expect(climbShown('lift', 40, min)).toBe(40);
    expect(climbShown('split', 1, min)).toBe(1);
    expect(climbShown('split', 451, min)).toBe(451);
    expect(climbShown('lift', 40, 50)).toBeNull();
  });

  it('fades the model’s edge from the file’s box: bands nested 1 km in, rising to near-opaque at the edge (#346)', () => {
    const box = { w: 17.1, s: 50.0, e: 17.3, n: 50.15 };
    const { insetM, opacity } = TOURS_MAP.edge;
    const veil = edgeVeil(box, insetM, opacity);
    expect(veil.features).toHaveLength(opacity.length);
    expect(opacity.length).toBeGreaterThanOrEqual(3);
    const ops = veil.features.map((f) => f.properties.opacity);
    expect(ops).toEqual(opacity);
    for (let k = 1; k < ops.length; k++) expect(ops[k]!).toBeGreaterThan(ops[k - 1]!);
    expect(ops.at(-1)!).toBeGreaterThanOrEqual(0.8);
    // the outermost band's outer edge is the box; the innermost's hole is insetM inside it; each band meets the next
    const outerBand = veil.features.at(-1)!.geometry.coordinates;
    expect(outerBand[0]![0]).toEqual([box.w, box.s]);
    expect(outerBand[0]![2]).toEqual([box.e, box.n]);
    const hole = veil.features[0]!.geometry.coordinates[1]!;
    expect((hole[0]![1]! - box.s) * 110540).toBeCloseTo(insetM, 0);
    expect((hole[0]![0]! - box.w) * 111320 * Math.cos((50.075 * Math.PI) / 180)).toBeCloseTo(insetM, 0);
    for (let k = 1; k < veil.features.length; k++) expect(veil.features[k]!.geometry.coordinates[1]![0]).toEqual(veil.features[k - 1]!.geometry.coordinates[0]![0]);
    // each ring closed
    for (const f of veil.features) for (const ring of f.geometry.coordinates) expect(ring.at(-1)).toEqual(ring[0]);
  });

  it('draws no fade for a file without a box, or a box that isn’t one: an old build, no crash (#346)', () => {
    const { insetM, opacity } = TOURS_MAP.edge;
    expect(edgeVeil(undefined, insetM, opacity).features).toEqual([]);
    expect(edgeVeil(null, insetM, opacity).features).toEqual([]);
    expect(edgeVeil({ w: 17.1, s: 50 }, insetM, opacity).features).toEqual([]);
    expect(edgeVeil({ w: 17.3, s: 50, e: 17.1, n: 50.15 }, insetM, opacity).features).toEqual([]);
    expect(edgeVeil({ w: '17.1', s: 50, e: 17.3, n: 50.15 }, insetM, opacity).features).toEqual([]);
  });

  it('stand alone, so the script can carry their source: no helper outside them, no named function inside', () => {
    const veil = new Function(`return (${String(edgeVeil)});`)() as typeof edgeVeil;
    expect(veil({ w: 1, s: 2, e: 1.2, n: 2.1 }, 1000, [0.3, 0.6])).toEqual(edgeVeil({ w: 1, s: 2, e: 1.2, n: 2.1 }, 1000, [0.3, 0.6]));
    for (const fn of [descentPieces, faceLines, loopFilter, climbShown, pinGroups, viewFor, edgeVeil]) {
      const source = String(fn);
      expect(source, fn.name).not.toMatch(/\b(const|let|var)\s+\w+\s*=\s*(async\s*)?(function\b|\([^()]*\)\s*=>|\w+\s*=>)/);
      expect(source.slice(source.indexOf('{')), fn.name).not.toMatch(/\bfunction\s+\w+\s*\(/);
    }
    // Rebuilt from its source alone, each answers the same.
    const copy = new Function(`return (${String(descentPieces)});`)() as typeof descentPieces;
    expect(copy(main.geometry.coordinates as number[][], [10, 20, 30])).toEqual(descentPieces(main.geometry.coordinates as number[][], [10, 20, 30]));
    const face = new Function(`return (${String(faceLines)});`)() as typeof faceLines;
    expect(face(FILE.features, main.geometry.coordinates as number[][], 150, 'down')).toEqual([4]);
    const filter = new Function(`return (${String(loopFilter)});`)() as typeof loopFilter;
    expect(filter(['x'], 'loop', 2)).toEqual(loopFilter(['x'], 'loop', 2));
    const climb = new Function(`return (${String(climbShown)});`)() as typeof climbShown;
    expect([climb('lift', -12, 20), climb('lift', 40, 20)]).toEqual([null, 40]);
    const groups = new Function(`return (${String(pinGroups)});`)() as typeof pinGroups;
    const features = [{ properties: { layer: 'base', id: 0, mode: 'split', name: 'A' }, geometry: { coordinates: [1, 2] } }, { properties: { layer: 'loop-main', loop: 0, runs: 3 }, geometry: { coordinates: [] } }];
    expect(groups(features)).toEqual(pinGroups(features));
    const view = new Function(`return (${String(viewFor)});`)() as typeof viewFor;
    expect(view('topo', true)).toBe('3d-topo');
  });

  it('picks the view from the base and the 3D toggle: simple, topo, 3d, 3d-topo (#380)', () => {
    expect([viewFor('simple', false), viewFor('topo', false), viewFor('simple', true), viewFor('topo', true)]).toEqual(['simple', 'topo', '3d', '3d-topo']);
    for (const id of ['simple', 'topo', '3d', '3d-topo']) expect(Object.keys(toursViews())).toContain(id);
  });
});

describe('MapLibre’s committed copy (docs/vendor/maplibre-gl/)', () => {
  // Read as the brand files' test does: base64, the one form the project's Node types allow; a missing file throws.
  const read = (path: string) => {
    const base64 = readFileSync(new URL(`../../${path}`, import.meta.url)).toString('base64');
    return new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
  };

  it('is the installed package’s version: a bump without copying again fails here', () => {
    const { version } = JSON.parse(read('node_modules/maplibre-gl/package.json')) as { version: string };
    for (const file of ['maplibre-gl.mjs', 'maplibre-gl-worker.mjs']) {
      const copy = read(`docs/vendor/maplibre-gl/${file}`);
      expect(copy.slice(0, 200), file).toContain(`blob/v${version}/LICENSE.txt`);
      expect(copy, file).toBe(read(`node_modules/maplibre-gl/dist/${file}`));
    }
    expect(read('docs/vendor/maplibre-gl/maplibre-gl.css')).toBe(read('node_modules/maplibre-gl/dist/maplibre-gl.css'));
    expect(read('docs/vendor/maplibre-gl/LICENSE.txt')).toContain('BSD');
  });

  it('is where the page loads it from', () => {
    expect(MAPLIBRE).toEqual({ module: '/vendor/maplibre-gl/maplibre-gl.mjs', css: '/vendor/maplibre-gl/maplibre-gl.css' });
  });
});
