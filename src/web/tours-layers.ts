// The tours map on a spot's page (#338, ADR 0024): what the map draws from the spot's tours file, as MapLibre
// sources and layers (ids prefixed `pd-`, so they never clash with a base style's), its four views, the layer
// switches and the links, all from one settings object with defaults (ADR 0011). Plus the pure steps the map script
// runs on a loop: its descent split into pieces by its own grade, its ways down on the face, its filter, its ↑. Plain
// TypeScript, no I/O: the page embeds `toursMapConfig` as JSON, and the script (`tours-map-script.ts`) carries the
// steps' own source, so they are tested here and run there unchanged.

import type { AvalancheRegion } from '../core/spots.ts';
import { TRAIL_COLOURS, TRAIL_COLOUR_HEX } from '../core/tours/osm.ts';
import type { ToursLayer } from '../core/tours/tours-file.ts';
import { loopMarksConfig } from './loop-marks-view.ts';

/** A spot's tours file, as the Worker serves it from R2 (ADR 0025). */
export const toursUrl = (spotId: string) => `/app/tours/${encodeURIComponent(spotId)}.json`;

/** MapLibre and its stylesheet, a committed copy served as files from docs/vendor/ (public, like docs/brand/). */
export const MAPLIBRE = { module: '/vendor/maplibre-gl/maplibre-gl.mjs', css: '/vendor/maplibre-gl/maplibre-gl.css' };

/** The line under a loop's details: every map says its tours are the model's. */
export const MODELLED_LOOP = 'modelled from terrain, 30 m · not a ridden track';

/** A [stop, value] pair of an interpolation. */
type Stop = readonly [number, number | string];

/** How the map draws, in one place: colours, widths in px, zooms, the views' tuning and the face's reach. */
export const TOURS_MAP = {
  /** The picked loop's descent, coloured by its own grade (°): one green, steeper darker; one width. */
  descent: { ramp: [[0, '#45a87c'], [8, '#1f9467'], [15, '#00804f'], [22, '#00613d'], [28, '#003f28']] as Stop[], widthPx: 4 },
  rideOut: { colour: '#86c9a8', widthPx: 4 },
  /** The way up: ink, dashed, a few px beside its centre where it shares a track with the ride-out (`beside`). */
  wayUp: { colour: '#1f2329', widthPx: 3, dash: [2, 1.6], besideOffsetPx: 4 },
  /** The car park or lift station: the brand's pin, smaller zoomed out. */
  base: {
    fill: '#1f9467',
    outline: '#1f2329',
    letter: '#f6f4ef',
    size: [[11, 0.6], [14, 1]] as Stop[],
    /** A pin with several loops shows their number at its top right: text size in px, its offset in ems by zoom (it follows the pin's size). */
    count: { sizePx: 11, haloPx: 2, offset: [[11, [0.6, -1.6]], [14, [1, -2.7]]] as readonly (readonly [number, readonly number[]])[] },
  },
  /** The whole spot's ways down as a heat: weight (log2(runs) ÷ 11)^3, a ramp fading in from transparent. */
  heat: {
    rgb: '0,128,79',
    weightOver: 11,
    weightPower: 3,
    alpha: [[0, 0], [0.1, 0.08], [0.3, 0.25], [0.6, 0.5], [1, 0.75]] as Stop[],
    radius: [[12, 8], [15, 22]] as Stop[],
    intensity: [[12, 0.5], [15, 1]] as Stop[],
  },
  /** The ways down as lines (a switch, off): wider the more runs took them, by ln(runs). */
  mainLines: { colour: '#00804f', width: [[0, 0.5], [3, 1.2], [6, 3.5]] as Stop[] },
  /** A picked loop's options on its face: the ways down within `withinM` metres of its descent, as a heat. */
  face: { withinM: 150, radius: [[13, 18], [16, 42]] as Stop[], intensity: 0.5, opacity: 0.9 },
  /**
   * Slopes over 30°, 35° and 40°: the safety colours, translucent. Always drawn. The `outline` class (30°) is its
   * edge only, a line in its colour, `widthPx` by zoom (#346): filled, it covered 29–58% of an alpine spot's map.
   */
  steep: { classes: [[30, '#e8c51a'], [35, '#f97316'], [40, '#d13a2a']] as Stop[], opacity: 0.3, outline: { deg: 30, widthPx: [[11, 1.2], [15, 2.5]] as Stop[], opacity: 0.9 } },
  /**
   * The model's box fades out at its edge (#346), where the heat and the steep slopes stop in a straight line: bands
   * of the background colour from `insetM` inside the box out to it, one per `opacity`, rising outward. Over our heat
   * and steep slopes, under the zones, OpenStreetMap's lines, the loop, the pins and names.
   */
  edge: { colour: '#ffffff', insetM: 1000, opacity: [0.2, 0.4, 0.6, 0.85] },
  /** Park and quiet zones: red dashed edge over a hatch. Always drawn. */
  zone: { colour: '#c0392b', widthPx: 1.4, dash: [3, 2], hatchPx: 8, hatchOpacity: 0.35 },
  lift: { colour: '#8b9096', widthPx: 1.2 },
  piste: {
    colours: { novice: '#16a34a', easy: '#2563eb', intermediate: '#dc2626', advanced: '#111111', expert: '#111111', freeride: '#f59e0b' } as Record<string, string>,
    otherColour: '#2563eb',
    widthPx: 3,
    opacity: 0.75,
  },
  trail: { pathColour: '#78716c', colour: '#57534e', pathWidthPx: 1, widthPx: 1.6 },
  /**
   * A marked hiking route in its own colour (#379), as on signposts: a thin white edge under it for contrast. Each
   * colour sits a few px to one side (`offsetsPx`, in the order of `TRAIL_COLOURS`) so routes sharing a way stay side by side.
   */
  hiking: { widthPx: 2.5, edgeColour: '#ffffff', edgeWidthPx: 0.75, offsetsPx: [0, 2, -2, 4, -4] },
  skitour: { colour: '#c2410c', widthPx: 2.5, dash: [4, 2] },
  label: { font: 'Noto Sans Regular', colour: '#1c1917', halo: '#ffffff', haloWidthPx: 1.5, sizePx: 12 },
  /** Simple and 3D: the base style's ground fills (by layer id) toned to one neutral, so the only strong green is ours. */
  neutral: { layers: 'landcover|park|wood|grass|forest|landuse|scrub|meadow', colour: '#e9e5dc', opacity: 0.6 },
  hillshade: 0.25,
  terrain: { exaggeration: 1.4, pitchLoop: 58, pitchNone: 55, maxPitch: 80 },
  paddingPx: 30,
  /** The map's credits (MapLibre's compact control, ⓘ): open when the map first appears, folded after this many ms. */
  creditsOpenMs: 5000,
  /** A lift loop's ↑ is its hike above the top station: shown from this many metres, else none (the lift icon says it rides up). */
  liftHikeMinM: 20,
  /** The plain background when the base map doesn't load: our lines still drawn. */
  blank: '#f6f4ef',
};

export type ToursMapSettings = typeof TOURS_MAP;

/** The three tile services (ADR 0024): OpenFreeMap's vector base, OpenTopoMap's tiles, AWS's terrain. */
const OPENFREEMAP = 'https://tiles.openfreemap.org';
const LIBERTY = `${OPENFREEMAP}/styles/liberty`;
const GLYPHS = `${OPENFREEMAP}/fonts/{fontstack}/{range}.pbf`;
const OPENTOPOMAP = ['a', 'b', 'c'].map((sub) => `https://${sub}.tile.opentopomap.org/{z}/{x}/{y}.png`);
const TERRARIUM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const TOPO_CREDIT = 'Kartendaten: © OpenStreetMap-Mitwirkende, SRTM | Kartendarstellung: © OpenTopoMap (CC-BY-SA)';
const TERRAIN_CREDIT = 'Terrain: Mapzen terrain tiles, AWS Open Data';
const OPENFREEMAP_CREDIT = 'OpenFreeMap © OpenMapTiles, data © OpenStreetMap contributors';

export type ViewId = 'simple' | 'topo' | '3d' | '3d-topo';
export type SwitchId = 'heat' | 'lines' | 'face' | 'routes' | 'pistes' | 'lifts' | 'places';

/** A view: its base style, whether its ground is toned neutral, its relief, and whether it stands on the terrain. */
export interface View {
  label: string;
  style: string | Record<string, unknown>;
  neutral: boolean;
  hillshade: number | null;
  terrain: boolean;
}

/** One of our layers, with what the script does with it: its switch, its loop filter, shown only with a loop picked. */
export interface ToursMapLayer {
  spec: { id: string; type: string; source: string; filter: unknown[]; layout?: Record<string, unknown>; paint?: Record<string, unknown> };
  /** The switch that shows it; none: always shown (park zones, steep slopes). */
  group?: SwitchId;
  /** With a loop picked (or a pin's loops being chosen from), only their features, by this property (`loop` on its lines, `loops`, the list, on a pin). */
  loopKey?: 'loop' | 'loops';
  /** Shown only with a loop picked. */
  picked?: true;
  /** The picked loop's ways down on its face: filtered by feature id (`faceLines`). */
  face?: true;
  /** Needs the base style's glyphs: left out on the plain background. */
  text?: true;
}

const FILE = 'pd-tours';
const PICK = 'pd-pick';
const PINS = 'pd-pins';
const VEIL = 'pd-veil';
const DEM = 'pd-dem';
const SHADE = 'pd-shade';

/** The filter for one of the file's layers: the names come from the file's own list, never retyped. */
const isLayer = (layer: ToursLayer) => ['==', ['get', 'layer'], layer];
const interpolate = (input: unknown[], stops: readonly Stop[]) => ['interpolate', ['linear'], input, ...stops.flat()];
const rgba = (rgb: string, alpha: number | string) => `rgba(${rgb},${alpha})`;

/** The heat's paint: a fading ramp of one colour; weight (log2(runs) ÷ over)^power. */
function heatPaint(s: ToursMapSettings, radius: readonly Stop[], intensity: unknown, opacity = 1) {
  return {
    'heatmap-weight': ['^', ['/', ['log2', ['max', 1, ['to-number', ['get', 'runs'], 1]]], s.heat.weightOver], s.heat.weightPower],
    'heatmap-intensity': intensity,
    'heatmap-radius': interpolate(['zoom'], radius),
    'heatmap-opacity': opacity,
    'heatmap-color': interpolate(['heatmap-density'], s.heat.alpha.map(([d, a]) => [d, rgba(s.heat.rgb, a)] as const)),
  };
}

/** Our layers, bottom to top: the heats, the slopes, the fade at the model's edge, the zones, OpenStreetMap's lines, the loop, the pins and names. */
export function toursLayers(s: ToursMapSettings = TOURS_MAP): ToursMapLayer[] {
  const line = { 'line-cap': 'round', 'line-join': 'round' };
  const label = { 'text-color': s.label.colour, 'text-halo-color': s.label.halo, 'text-halo-width': s.label.haloWidthPx };
  const text = (field: unknown[]) => ({ 'text-field': field, 'text-font': [s.label.font], 'text-size': s.label.sizePx, 'text-anchor': 'top', 'text-offset': [0, 0.3] });
  // A marked hiking route: a trail of kind `hiking` with a colour (no colour, null or missing, stays grey in `pd-trail`, which leaves these out).
  const coloured = ['all', isLayer('trail'), ['==', ['get', 'kind'], 'hiking'], ['==', ['typeof', ['get', 'colour']], 'string']];
  const hikingOffset = ['match', ['get', 'colour'], ...TRAIL_COLOURS.flatMap((name, i) => [TRAIL_COLOUR_HEX[name], s.hiking.offsetsPx[i] ?? 0]), 0];
  return [
    { spec: { id: 'pd-heat', type: 'heatmap', source: FILE, filter: isLayer('down'), paint: heatPaint(s, s.heat.radius, interpolate(['zoom'], s.heat.intensity)) }, group: 'heat' },
    { spec: { id: 'pd-face', type: 'heatmap', source: FILE, filter: isLayer('down'), paint: heatPaint(s, s.face.radius, s.face.intensity, s.face.opacity) }, group: 'face', face: true },
    {
      spec: {
        id: 'pd-down',
        type: 'line',
        source: FILE,
        filter: isLayer('down'),
        layout: line,
        paint: { 'line-color': s.mainLines.colour, 'line-width': interpolate(['ln', ['max', 1, ['to-number', ['get', 'runs'], 1]]], s.mainLines.width) },
      },
      group: 'lines',
    },
    {
      spec: {
        id: 'pd-steep',
        type: 'fill',
        source: FILE,
        filter: isLayer('steep'),
        // the outline class isn't filled: below the next class, transparent
        paint: { 'fill-color': ['step', ['to-number', ['get', 'deg'], 0], 'rgba(0,0,0,0)', ...s.steep.classes.filter(([deg]) => deg !== s.steep.outline.deg).flatMap(([deg, c]) => [deg, c])], 'fill-opacity': s.steep.opacity },
      },
    },
    {
      // the outline class (30°) as its edge only, in its own colour (#346); always drawn, like the fill
      spec: {
        id: 'pd-steep-30',
        type: 'line',
        source: FILE,
        filter: ['all', isLayer('steep'), ['==', ['to-number', ['get', 'deg'], 0], s.steep.outline.deg]],
        layout: line,
        paint: { 'line-color': s.steep.classes.find(([deg]) => deg === s.steep.outline.deg)?.[1] ?? 'rgba(0,0,0,0)', 'line-width': interpolate(['zoom'], s.steep.outline.widthPx), 'line-opacity': s.steep.outline.opacity },
      },
    },
    // the fade at the model's box (#346): over the heat and the steep slopes, which stop at it; its bands from the file's `meta.box` (`edgeVeil`)
    { spec: { id: 'pd-veil', type: 'fill', source: VEIL, filter: ['has', 'opacity'], paint: { 'fill-color': s.edge.colour, 'fill-opacity': ['get', 'opacity'], 'fill-antialias': false } } },
    { spec: { id: 'pd-zone', type: 'fill', source: FILE, filter: isLayer('park-zone'), paint: { 'fill-pattern': 'pd-hatch' } } },
    { spec: { id: 'pd-zone-edge', type: 'line', source: FILE, filter: isLayer('park-zone'), paint: { 'line-color': s.zone.colour, 'line-width': s.zone.widthPx, 'line-dasharray': s.zone.dash } } },
    {
      spec: {
        id: 'pd-trail',
        type: 'line',
        source: FILE,
        filter: ['all', isLayer('trail'), ['!', coloured]],
        paint: {
          'line-color': ['match', ['get', 'kind'], 'path', s.trail.pathColour, s.trail.colour],
          'line-width': ['match', ['get', 'kind'], 'path', s.trail.pathWidthPx, s.trail.widthPx],
        },
      },
      group: 'routes',
    },
    // The marked hiking routes in their colours (#379): the edge under, the colour over, both beside each other by colour.
    { spec: { id: 'pd-hiking-edge', type: 'line', source: FILE, filter: coloured, layout: line, paint: { 'line-color': s.hiking.edgeColour, 'line-width': s.hiking.widthPx + 2 * s.hiking.edgeWidthPx, 'line-offset': hikingOffset } }, group: 'routes' },
    { spec: { id: 'pd-hiking', type: 'line', source: FILE, filter: coloured, layout: line, paint: { 'line-color': ['get', 'colour'], 'line-width': s.hiking.widthPx, 'line-offset': hikingOffset } }, group: 'routes' },
    { spec: { id: 'pd-skitour', type: 'line', source: FILE, filter: isLayer('skitour'), paint: { 'line-color': s.skitour.colour, 'line-width': s.skitour.widthPx, 'line-dasharray': s.skitour.dash } }, group: 'routes' },
    {
      spec: {
        id: 'pd-piste',
        type: 'line',
        source: FILE,
        filter: isLayer('piste'),
        paint: {
          'line-color': ['match', ['get', 'difficulty'], ...Object.entries(s.piste.colours).flat(), s.piste.otherColour],
          'line-width': s.piste.widthPx,
          'line-opacity': s.piste.opacity,
        },
      },
      group: 'pistes',
    },
    { spec: { id: 'pd-lift', type: 'line', source: FILE, filter: isLayer('lift'), paint: { 'line-color': s.lift.colour, 'line-width': s.lift.widthPx } }, group: 'lifts' },
    { spec: { id: 'pd-out', type: 'line', source: FILE, filter: isLayer('loop-out'), layout: line, paint: { 'line-color': s.rideOut.colour, 'line-width': s.rideOut.widthPx } }, loopKey: 'loop', picked: true },
    {
      spec: {
        id: 'pd-up',
        type: 'line',
        source: FILE,
        filter: isLayer('loop-up'),
        paint: {
          'line-color': s.wayUp.colour,
          'line-width': s.wayUp.widthPx,
          'line-dasharray': s.wayUp.dash,
          'line-offset': ['case', ['==', ['get', 'beside'], true], s.wayUp.besideOffsetPx, 0],
        },
      },
      loopKey: 'loop',
    },
    {
      // The descent's pieces, each its mean grade (`descentPieces`), in the pick source: MapLibre can't colour a line per point.
      spec: { id: 'pd-descent', type: 'line', source: PICK, filter: ['has', 'grade'], layout: line, paint: { 'line-color': interpolate(['get', 'grade'], s.descent.ramp), 'line-width': s.descent.widthPx } },
      picked: true,
    },
    {
      spec: {
        id: BASE_LAYER,
        type: 'symbol',
        source: PINS,
        filter: ['has', 'loops'],
        // One pin per place (`pinGroups`); a lift loop starts at a lift's bottom station, not a car park: its own letter (#369)
        layout: { 'icon-image': ['match', ['get', 'mode'], 'lift', PIN_IMAGE.lift, PIN_IMAGE.split], 'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-size': interpolate(['zoom'], s.base.size) },
      },
      loopKey: 'loops',
    },
    {
      // The number of loops on a pin with more than one, small at its top right.
      spec: {
        id: COUNT_LAYER,
        type: 'symbol',
        source: PINS,
        filter: ['>', ['get', 'count'], 1],
        layout: {
          'text-field': ['to-string', ['get', 'count']],
          'text-font': [s.label.font],
          'text-size': s.base.count.sizePx,
          'text-anchor': 'center',
          'text-offset': ['interpolate', ['linear'], ['zoom'], ...s.base.count.offset.flatMap(([zoom, at]) => [zoom, ['literal', at]])],
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': s.base.letter, 'text-halo-color': s.base.outline, 'text-halo-width': s.base.count.haloPx },
      },
      loopKey: 'loops',
      text: true,
    },
    {
      spec: { id: 'pd-peak', type: 'symbol', source: FILE, filter: isLayer('peak'), layout: text(['concat', '▲ ', ['coalesce', ['get', 'name'], ''], ' ', ['coalesce', ['get', 'ele'], '']]), paint: label },
      group: 'places',
      text: true,
    },
    { spec: { id: 'pd-hut', type: 'symbol', source: FILE, filter: isLayer('hut'), layout: text(['concat', '⌂ ', ['coalesce', ['get', 'name'], '']]), paint: label }, group: 'places', text: true },
  ];
}

/** The layer switches, in the sheet's order, with their default state. Park zones and steep slopes have none. */
export const TOURS_SWITCHES: readonly { id: SwitchId; label: string; on: boolean }[] = [
  { id: 'heat', label: 'Whole-spot heat', on: true },
  { id: 'lines', label: 'Main lines', on: false },
  { id: 'face', label: 'Options on the face (a picked loop)', on: false },
  { id: 'routes', label: 'Mapped ski-touring routes and trails', on: false },
  { id: 'pistes', label: 'Pistes', on: false },
  { id: 'lifts', label: 'Lifts', on: true },
  { id: 'places', label: 'Huts and peaks', on: true },
];

/** The links opening at the map's centre and zoom: {z}, {lat}, {lon}, and the view's corners {s} {w} {n} {e}. */
export const TOURS_LINKS: readonly { label: string; url: string }[] = [
  { label: 'Strava heatmap', url: 'https://www.strava.com/maps/global-heatmap?sport=BackcountrySki#{z}/{lat}/{lon}' },
  { label: 'Mapy.cz winter', url: 'https://mapy.cz/zimni?x={lon}&y={lat}&z={z}' },
  { label: 'Wikiloc', url: 'https://www.wikiloc.com/wikiloc/map.do?sw={s},{w}&ne={n},{e}' },
  { label: 'OpenStreetMap', url: 'https://www.openstreetmap.org/#map={z}/{lat}/{lon}' },
];

/**
 * The views (ADR 0024, amended #338, #380): Simple, the default; Topo, OpenTopoMap's tiles; 3D, Simple on the terrain;
 * 3D topo, Topo's tiles on the terrain. The page shows them as a base (Simple or Topo) and a 3D toggle (`viewFor`).
 */
export function toursViews(s: ToursMapSettings = TOURS_MAP): Record<ViewId, View> {
  const topo = {
    version: 8,
    glyphs: GLYPHS,
    sources: { 'pd-otm': { type: 'raster', tiles: OPENTOPOMAP, tileSize: 256, maxzoom: 17, attribution: TOPO_CREDIT } },
    layers: [{ id: 'pd-otm', type: 'raster', source: 'pd-otm' }],
  };
  return {
    simple: { label: 'Simple', style: LIBERTY, neutral: true, hillshade: s.hillshade, terrain: false },
    topo: { label: 'Topo', style: topo, neutral: false, hillshade: null, terrain: false },
    '3d': { label: '3D', style: LIBERTY, neutral: true, hillshade: s.hillshade, terrain: true },
    // The same tiles and zoom limit as Topo (no prefetching), no hillshade, ground not toned: the tiles are the relief.
    '3d-topo': { label: '3D topo', style: topo, neutral: false, hillshade: null, terrain: true },
  };
}

/** The pins' layer: the map script picks a pin's loop when it's tapped, or opens the chooser for a pin with several (#369, #383). */
export const BASE_LAYER = 'pd-base';

/** The small number of loops on a pin that has more than one. */
export const COUNT_LAYER = 'pd-base-count';

/** A base's pin image by its mode (#369): a split loop's car park, P; a lift loop's bottom station, L. */
export const PIN_IMAGE = { split: 'pd-pin-split', lift: 'pd-pin-lift' } as const;

/** The letter on each pin, as a path in the pin's box. */
const PIN_LETTER: Record<keyof typeof PIN_IMAGE, string> = { split: 'M-3 11 V1.5 H1 A3 3 0 0 1 1 7.5 H-3', lift: 'M-2.5 1.5 V11 H3.5' };

/** A base's pin as SVG: a teardrop in the loop's green, ink outline, a pale letter (P car park, L lift station). */
export const pinSvg = (mode: keyof typeof PIN_IMAGE, s: ToursMapSettings = TOURS_MAP) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="59" viewBox="-12 -5.5 24 29.5"><path d="M0 22 C0 22 -10 12 -10 6 A10 10 0 0 1 10 6 C10 12 0 22 0 22 Z" fill="${s.base.fill}" stroke="${s.base.outline}" stroke-width="1.8" stroke-linejoin="round"/><path d="${PIN_LETTER[mode]}" fill="none" stroke="${s.base.letter}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

/**
 * Everything the map script needs for a spot, embedded in its page as JSON: the file's address, MapLibre's files, the
 * layer names it reads, the sources and layers, the views, the switches and links, the credits, the images' looks,
 * and the spot's own avalanche region (a loop in another region gets its own name and a link, never this level).
 */
export function toursMapConfig(spotId: string, avalanche: AvalancheRegion | null, s: ToursMapSettings = TOURS_MAP) {
  const empty = { type: 'FeatureCollection', features: [] };
  const dem = { type: 'raster-dem', tiles: [TERRARIUM], encoding: 'terrarium', tileSize: 256, maxzoom: 14 };
  return {
    url: toursUrl(spotId),
    maplibre: MAPLIBRE,
    names: { base: 'base', main: 'loop-main', down: 'down' } satisfies Record<string, ToursLayer>,
    file: FILE,
    pick: PICK,
    pinSource: PINS,
    veil: VEIL,
    edge: { insetM: s.edge.insetM, opacity: s.edge.opacity },
    sources: {
      // No simplifying (`tolerance: 0`): it drops short pieces; ids are the features' order, for the face's filter.
      [FILE]: { type: 'geojson', data: toursUrl(spotId), tolerance: 0, generateId: true },
      [PICK]: { type: 'geojson', data: empty, tolerance: 0 },
      [PINS]: { type: 'geojson', data: empty },
      [VEIL]: { type: 'geojson', data: empty },
      [DEM]: { ...dem, attribution: TERRAIN_CREDIT },
      [SHADE]: dem,
    },
    dem: DEM,
    shade: SHADE,
    layers: toursLayers(s),
    views: toursViews(s),
    switches: TOURS_SWITCHES,
    links: TOURS_LINKS,
    credits: [OPENFREEMAP_CREDIT, TOPO_CREDIT, TERRAIN_CREDIT],
    baseLayer: BASE_LAYER,
    pins: { [PIN_IMAGE.split]: pinSvg('split', s), [PIN_IMAGE.lift]: pinSvg('lift', s) },
    zone: { colour: s.zone.colour, hatchPx: s.zone.hatchPx, hatchOpacity: s.zone.hatchOpacity },
    neutral: s.neutral,
    terrain: s.terrain,
    paddingPx: s.paddingPx,
    faceWithinM: s.face.withinM,
    liftHikeMinM: s.liftHikeMinM,
    creditsOpenMs: s.creditsOpenMs,
    steep: s.steep.classes,
    blank: { version: 8, sources: {}, layers: [{ id: 'pd-blank', type: 'background', paint: { 'background-color': s.blank } }] },
    avalanche,
    modelled: MODELLED_LOOP,
    marks: loopMarksConfig(spotId),
  };
}

export type ToursMapConfig = ReturnType<typeof toursMapConfig>;

/** Every layer name a filter of ours reads: a test checks each is the file's own (TOURS_LAYERS). */
export const layersRead = (layers: ToursMapLayer[]) =>
  [...new Set(layers.flatMap((l) => (l.spec.filter[0] === '==' ? [l.spec.filter[2] as string] : l.spec.filter[0] === 'all' ? [(l.spec.filter[1] as unknown[])[2] as string] : [])))];

// The steps below run in the browser as their own source (`String(fn)`, tours-map-script.ts): each stands
// alone, with no helper outside it and no named function inside it (the Worker's bundler would wrap a named one in
// a helper the browser hasn't got; a test checks).

/** The view a base ('simple' or 'topo') and the 3D toggle make: simple, topo, 3d (Simple in 3D) or 3d-topo. */
export function viewFor(base: string, three: boolean): ViewId {
  if (base === 'topo') return three ? '3d-topo' : 'topo';
  return three ? '3d' : 'simple';
}

/**
 * The fade at the model's edge (#346): from the file's `meta.box` ({w, s, e, n}, the box it was built on), one band
 * per `opacity`, nested from `insetM` metres inside the box out to its edge, the innermost first; each a ring (the
 * band's outer edge, its inner edge a hole) with its `opacity`, rising outward. A file without a box (built before it
 * had one), or a box that isn't one, has no fade. Metres on a flat projection at the box's middle, fine over 16 km.
 */
export function edgeVeil(box: unknown, insetM: number, opacity: readonly number[]) {
  const features: { type: 'Feature'; properties: { opacity: number }; geometry: { type: 'Polygon'; coordinates: number[][][] } }[] = [];
  const b = (box && typeof box === 'object' ? box : {}) as Record<string, unknown>;
  const [w, s, e, n] = [b.w, b.s, b.e, b.n].map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : NaN));
  if (!(w! < e!) || !(s! < n!)) return { type: 'FeatureCollection', features };
  const mLat = 1 / 110540;
  const mLon = 1 / (111320 * Math.cos((((s! + n!) / 2) * Math.PI) / 180));
  const count = opacity.length;
  for (let k = 0; k < count; k++) {
    // the band's inner and outer edge, metres inside the box
    const inner = (insetM * (count - k)) / count;
    const outer = (insetM * (count - k - 1)) / count;
    const ring = [outer, inner].map((d, hole) => {
      const [x0, y0, x1, y1] = [w! + d * mLon, s! + d * mLat, e! - d * mLon, n! - d * mLat];
      // the outer edge anticlockwise, the hole clockwise
      return hole ? [[x0, y0], [x0, y1], [x1, y1], [x1, y0], [x0, y0]] : [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
    });
    features.push({ type: 'Feature', properties: { opacity: opacity[k]! }, geometry: { type: 'Polygon', coordinates: ring } });
  }
  return { type: 'FeatureCollection', features };
}

/**
 * A descent split into one piece per segment, each with the mean of its two points' grades (°): MapLibre colours a
 * line by a property, not per point. A two-point descent is one piece; fewer points, none.
 */
export function descentPieces(coords: number[][], grade: number[]) {
  const features = [];
  for (let k = 1; k < coords.length; k++) {
    const a = coords[k - 1]!;
    const b = coords[k]!;
    const g = ((grade[k - 1] ?? 0) + (grade[k] ?? 0)) / 2;
    features.push({ type: 'Feature', properties: { grade: Math.round(g * 10) / 10 }, geometry: { type: 'LineString', coordinates: [[a[0], a[1]], [b[0], b[1]]] } });
  }
  return { type: 'FeatureCollection', features };
}

/**
 * The indices, in the file's order, of its `layer` lines (the ways down) with a point within `withinM` metres of a
 * descent's line: the picked loop's options on its face. Metres on a local flat projection, fine over a face.
 */
export function faceLines(features: { properties: { layer: string }; geometry: { coordinates: unknown } }[], descent: number[][], withinM: number, layer: string): number[] {
  const out: number[] = [];
  if (!descent.length) return out;
  const lat0 = (descent[0]![1]! * Math.PI) / 180;
  const mx = 111320 * Math.cos(lat0);
  const my = 110540;
  const max2 = withinM * withinM;
  for (let i = 0; i < features.length; i++) {
    const f = features[i]!;
    if (f.properties.layer !== layer) continue;
    const points = f.geometry.coordinates as number[][];
    let near = false;
    for (let p = 0; p < points.length && !near; p++) {
      const px = points[p]![0]! * mx;
      const py = points[p]![1]! * my;
      for (let k = 0; k < descent.length && !near; k++) {
        const ax = descent[k]![0]! * mx;
        const ay = descent[k]![1]! * my;
        const b = descent[Math.min(k + 1, descent.length - 1)]!;
        const dx = b[0]! * mx - ax;
        const dy = b[1]! * my - ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
        const ex = ax + t * dx - px;
        const ey = ay + t * dy - py;
        near = ex * ex + ey * ey <= max2;
      }
    }
    if (near) out.push(i);
  }
  return out;
}

/**
 * A loop's ↑ in metres, or null for none: a split loop's climb always; a lift loop's `gainM` is its hike above the
 * top station, 0 or below for a descent starting at or under it, so shown only from `liftHikeMinM`.
 */
export function climbShown(mode: string, gainM: number, liftHikeMinM: number): number | null {
  return mode === 'lift' && !(gainM >= liftHikeMinM) ? null : gainM;
}

/**
 * A loop's title, the same in the list, its details and a pin's chooser (#384): its name and its top's height
 * ("Example Peak – Example Village N 1362 m", #426); a name without a top's name is the height already ("1362 m N"),
 * shown as it is. The list's and the chooser's rows cut a long one with an ellipsis, the details show it whole. A file
 * from before loops had names: the top's name, or "Unnamed top", and its height.
 */
export function loopTitle(p: { name?: string | null; top?: { name: string | null; ele: number } | null }): string {
  if (p.name) return p.top && p.top.name ? p.name + ' ' + p.top.ele + ' m' : p.name;
  return ((p.top && p.top.name) || 'Unnamed top') + (p.top ? ' ' + p.top.ele + ' m' : '');
}

/**
 * A loop's title once it leaves the app, as a GPX file's name and its track's (#457): `loopTitle` and its mode, "Example
 * Peak W 1 1362 m (lift)". Names are unique within a mode only, so a split and a lift loop may share one; on a watch
 * or in a folder, without the list's Split and Lift headings, the mode tells them apart. No mode: the title alone.
 */
export function exportTitle(p: { name?: string | null; top?: { name: string | null; ele: number } | null; mode?: string | null }): string {
  return loopTitle(p) + (p.mode ? ' (' + p.mode + ')' : '');
}

/**
 * A layer's filter with a loop picked, or the loops of a pin being chosen from (a list of numbers): only their
 * features, by `key`; none, the filter as it is. The key `loops` is a pin's own list: any of the loops is in it.
 */
export function loopFilter(filter: unknown[], key: string, loop: number | number[] | null): unknown[] {
  if (loop === null) return filter;
  const ids = Array.isArray(loop) ? loop : [loop];
  if (key === 'loops') return ['all', filter, ['any', ...ids.map((n) => ['in', n, ['get', key]])]];
  return ['all', filter, Array.isArray(loop) ? ['in', ['get', key], ['literal', loop]] : ['==', ['get', key], loop]];
}

/** A pin's place as the file's `base` and `loop-main` features give it, the fields `pinGroups` reads. */
export interface PinFeature {
  properties: { layer: string; id?: number; loop?: number; mode?: string; name?: string | null; runs?: number };
  geometry: { coordinates: unknown };
}

/**
 * One pin per place: the file's `base` features grouped by the same point (rounded to 5 decimals) and the same mode.
 * A group is its point, mode, the busiest loop's base name and its loop ids, busiest first (by the `runs` of the
 * `main` features; a tie keeps the lower id).
 */
export function pinGroups(features: PinFeature[], base = 'base', main = 'loop-main') {
  const runs: Record<string, number> = {};
  for (const f of features) if (f.properties.layer === main) runs[String(f.properties.loop)] = f.properties.runs ?? 0;
  const found: Record<string, { lon: number; lat: number; mode: string; members: { id: number; runs: number; name: string | null }[] }> = {};
  for (const f of features) {
    if (f.properties.layer !== base) continue;
    const at = f.geometry.coordinates as number[];
    const lon = Math.round(at[0]! * 1e5) / 1e5;
    const lat = Math.round(at[1]! * 1e5) / 1e5;
    const mode = f.properties.mode || 'split';
    const id = f.properties.id as number;
    const key = mode + ',' + lon + ',' + lat;
    if (!found[key]) found[key] = { lon, lat, mode, members: [] };
    found[key]!.members.push({ id, runs: runs[String(id)] ?? 0, name: f.properties.name ?? null });
  }
  return Object.keys(found).map((key) => {
    const g = found[key]!;
    const members = g.members.slice().sort((a, b) => b.runs - a.runs || a.id - b.id);
    return { lon: g.lon, lat: g.lat, mode: g.mode, name: members[0]!.name, loops: members.map((m) => m.id) };
  });
}
