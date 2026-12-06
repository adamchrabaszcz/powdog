// The phone page's pictures (#174): the icons, the score gauge, confidence as dots, snow as layers and
// a score as a bar. Drawn here as inline SVG or plain elements, so the page still runs no script and every
// phone shows the same. Plain TypeScript, no I/O.

import { type Confidence, DEFAULT_SCORING } from '../core/scoring/index.ts';

/** Worth going for: the same bar as a pick alert and the menu bar's filled circle. */
export const WORTH_GOING_FROM = DEFAULT_SCORING.alerts.minScore;

/** Line icons on a 20 px grid, in the text's colour: the four ways of riding, then the kinds of reason. */
const PATHS = {
  lift: '<path d="M1 3 19 6"/><path d="M10 4.5V8"/><rect x="5" y="8" width="10" height="9" rx="2"/><path d="M5 12h10"/>',
  splitboard: '<rect x="2" y="8" width="16" height="4.5" rx="2.25" transform="rotate(-25 10 10)"/><path d="M6.5 11.5l1 1.7M12 9l1 1.7"/>',
  dog: '<ellipse cx="10" cy="13.5" rx="4" ry="3.2"/><circle cx="4.6" cy="9" r="1.6"/><circle cx="8" cy="5.6" r="1.6"/><circle cx="12" cy="5.6" r="1.6"/><circle cx="15.4" cy="9" r="1.6"/>',
  piste: '<path d="M1 17 8 4l4 6 2-3 5 10Z"/><path d="M7 14l2-2 2 1.5 2-2"/>',
  avalanche: '<path d="M10 2 18 17H2Z"/><path d="M10 8v4M10 14.5v.3"/>',
  sun: '<circle cx="10" cy="10" r="3.6"/><path d="M10 1.5v2M10 16.5v2M1.5 10h2M16.5 10h2M4 4l1.4 1.4M14.6 14.6 16 16M4 16l1.4-1.4M14.6 5.4 16 4"/>',
  temp: '<path d="M8 3.5a2 2 0 0 1 4 0V11a3.6 3.6 0 1 1-4 0Z"/><path d="M10 8v5"/>',
  snow: '<path d="M10 1.5v17M2.6 5.7l14.8 8.6M2.6 14.3l14.8-8.6"/>',
  car: '<path d="M2 12l1.6-5h12.8L18 12v4H2Z"/><circle cx="5.8" cy="14" r="1"/><circle cx="14.2" cy="14" r="1"/>',
  pin: '<path d="M10 18s-5.5-5.4-5.5-9.5a5.5 5.5 0 0 1 11 0C15.5 12.6 10 18 10 18Z"/><circle cx="10" cy="8.5" r="2"/>',
  dot: '<circle cx="10" cy="10" r="2"/>',
};
export type Icon = keyof typeof PATHS;

/**
 * An icon; decorative, as the words next to it say the same. Its kind is prefixed (`ico-snow`), so it never
 * meets a rule for something else of that name (a bare "snow" drew as the Snow card, #174 review).
 */
export const icon = (kind: Icon, size = 20) =>
  `<svg class="ico ico-${kind}" width="${size}" height="${size}" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[kind]}</svg>`;

/**
 * A reason's icon, from its words: scoring writes plain sentences, and the icon only helps the eye find
 * them (the avalanche line first of all), so a reason it doesn't recognise gets a plain dot.
 */
export function reasonIcon(reason: string): Icon {
  if (/avalanche/i.test(reason)) return 'avalanche';
  if (/drive|from home/i.test(reason)) return 'car';
  if (/sun|cloud|wind|calm|visib/i.test(reason)) return 'sun';
  if (/°C|cold|warm|frozen|soft|icy|crust/i.test(reason)) return 'temp';
  if (/snow|cm|powder|depth/i.test(reason)) return 'snow';
  return 'dot';
}

/**
 * The score as a gauge: a 270° arc filled to the score, green from `WORTH_GOING_FROM` (marked by a tick),
 * tan below it, the number in the middle. Named for screen readers.
 */
export function gauge(score: number, size: number): string {
  const r = 34;
  const c = 2 * Math.PI * r;
  const arc = c * 0.75;
  const angle = ((135 + (270 * WORTH_GOING_FROM) / 100) * Math.PI) / 180;
  const at = (radius: number) => `${round(42 + radius * Math.cos(angle))} ${round(42 + radius * Math.sin(angle))}`;
  const colour = score >= WORTH_GOING_FROM ? 'var(--high)' : 'var(--accent)';
  const ring = (stroke: string, length: number) =>
    `<circle cx="42" cy="42" r="${r}" fill="none" stroke="${stroke}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${round(length)} ${round(c)}" transform="rotate(135 42 42)"/>`;
  return `<svg class="gauge" width="${size}" height="${size}" viewBox="0 0 84 84" role="img" aria-label="score ${score} of 100">${ring('var(--track)', arc)}${
    score > 0 ? ring(colour, (arc * Math.min(score, 100)) / 100) : ''
  }<path d="M${at(27)}L${at(41)}" stroke="var(--high)" stroke-width="2.5"/><text x="42" y="50" text-anchor="middle">${score}</text></svg>`;
}
const round = (n: number) => Math.round(n * 10) / 10;

/** Confidence as three dots, as many filled as it's sure (#174 review: no word next to them); named for screen readers. */
export const confidenceDots = (c: Confidence) => {
  const filled = { low: 1, medium: 2, high: 3 }[c];
  return `<span class="dots3 ${c}" role="img" aria-label="${c} confidence">${[1, 2, 3].map((i) => (i <= filled ? '<i class="on"></i>' : '<i></i>')).join('')}</span>`;
};

/** Snow as layers (#174): one up to the first bound, two up to the second, three above it. */
export const LAYER_CM = [20, 40] as const;
export const layers = (cm: number) => (cm <= 0 ? 0 : cm <= LAYER_CM[0] ? 1 : cm <= LAYER_CM[1] ? 2 : 3);
/** The amount that sets the layers: the middle of the low and high figures, or the one figure there is. */
export const likelyCm = (x: { lo: number | null; hi: number | null; cm?: number }) =>
  x.lo !== null && x.hi !== null ? Math.round((x.lo + x.hi) / 2) : Math.round(x.cm ?? 0);

/** A stack of layers: as many `<b>` as layers, drawn bottom up by the CSS. Spans only, so it fits a `<summary>`. */
export const layerBlocks = (cm: number) => '<b></b>'.repeat(layers(cm));

/** A stack with its caption, for an opened card: the model or the runs' figure, in cm. */
export const captionedStack = (label: string, cm: number, pale = false) =>
  `<figure class="stack${pale ? ' pale' : ''}"><span class="layers" aria-hidden="true">${layerBlocks(cm) || '<b class="none"></b>'}</span><figcaption><b>${cm} cm</b>${label}</figcaption></figure>`;

/**
 * A score as a bar against the worth-going line, coloured by how sure it is; a near miss is hollow, up to
 * the score it would have had. Named for screen readers.
 */
export function scoreBar(score: number | null, confidence: Confidence, out = false): string {
  const w = 200;
  const x = (s: number) => round((s / 100) * w);
  const label = score === null ? 'out' : out ? `would score ${score}` : `score ${score}`;
  const fill =
    score === null
      ? ''
      : out
        ? `<rect x="0.75" y="2.75" width="${Math.max(x(score) - 1.5, 0)}" height="10.5" rx="5" fill="none" stroke="var(--muted)" stroke-width="1.5" stroke-dasharray="4 3"/>`
        : `<rect x="0" y="2" width="${x(score)}" height="12" rx="6" fill="var(--${confidence})"/>`;
  return `<svg class="bar" viewBox="0 0 ${w} 16" preserveAspectRatio="none" role="img" aria-label="${label}"><rect x="0" y="2" width="${w}" height="12" rx="6" fill="var(--track)"/>${fill}<path d="M${x(WORTH_GOING_FROM)} 0V16" stroke="var(--high)" stroke-width="1.5" stroke-dasharray="3 2"/></svg>`;
}

/** A mountain ridge behind Best's answer: a far range, snow caps, a near slope. */
export const RIDGE =
  '<svg class="ridge" viewBox="0 0 400 70" preserveAspectRatio="none" aria-hidden="true"><path d="M0 70V44l40-18 30 12 46-30 38 24 30-10 44 22 50-30 40 20 36-12 46 26v42Z" fill="var(--ridge)"/><path d="M116 8l-14 9 10 2 10-5 9 5ZM290 18l-12 8 9 1 7-4 9 3Z" fill="var(--cap)"/><path d="M0 70V58l60-14 50 10 70-18 60 16 60-10 100 16v12Z" fill="var(--card)" opacity=".7"/></svg>';
