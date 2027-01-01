// The phone page's pictures (#174): the icons, the score gauge, confidence as dots, a day's weather as a
// row of icons with numbers, snow as bars and a score as a bar. Drawn here as inline SVG or plain elements,
// so the page still runs no script and every phone shows the same. Plain TypeScript, no I/O.

import { ASPECTS, type Aspect, PROBLEM_NAMES, READ_THE_BULLETIN, bandLabel, bandWords, bulletinEnded, bulletinWords, expiredWords, problemWords } from '../core/avalanche.ts';
import type { BaseFacts, DayFacts, SnowFacts } from '../core/day-facts.ts';
import { type DayLiftStatus, LIFTRADAR_URL, OPEN_WORDS, countsWords, creditHost, isUntrackedReason, reportWords, statusOfWords, statusOn } from '../core/lift-status.ts';
import { ABOVE_THE_CLOUDS, type AvalancheLevel, type Confidence, DEFAULT_SCORING, type DepthState, type Score, TOP_DEPTH_WORDS, isAvalancheLine, isSafetyNote } from '../core/scoring/index.ts';
import { isNoLevelNote, isNotOutYetNote } from '../core/scoring/parts.ts';
import type { LatestView } from '../core/serve.ts';
import { SOURCE_LABELS, type StationNote, readingDay } from '../core/stations.ts';
import { esc } from './html.ts';

/** Worth going for: the same bar as a pick alert and the menu bar's filled circle. */
export const WORTH_GOING_FROM = DEFAULT_SCORING.alerts.minScore;

const round = (n: number) => Math.round(n * 10) / 10;

/** The sun's rays around (cx, cy), for the sky icons. */
const rays = (cx: number, cy: number, r: number) =>
  [0, 45, 90, 135, 180, 225, 270, 315]
    .map((a) => {
      const t = (a * Math.PI) / 180;
      return `M${round(cx + Math.cos(t) * (r + 2.5))} ${round(cy + Math.sin(t) * (r + 2.5))}L${round(cx + Math.cos(t) * (r + 5))} ${round(cy + Math.sin(t) * (r + 5))}`;
    })
    .join('');
const cloud = (dx = 0, dy = 0) => `M${7 + dx} ${19 + dy}h10a4 4 0 0 0 0-8 5.5 5.5 0 0 0-10.5 1.5A3.3 3.3 0 0 0 ${7 + dx} ${19 + dy}Z`;

// The base icon's mountain and hut, grey (#241): the top's icon draws its summits over them, the snowpack mark
// its snow down the slopes.
const MOUNTAIN = '<path d="M3 16.5 10 5.5l3.5 5 2.5-3 5.5 9" opacity=".45"/>';
const HUT = '<path d="M2 20.5h20" opacity=".45"/><path d="M6 20.5V17l3-2.5 3 2.5v3.5" opacity=".45"/>';
const SUMMITS = '<path d="M7.2 9.9 10 5.5l2.3 3.3M14.75 9 16 7.5l1.2 2"/>';
/** The mountain's snow down to `y` on the 24 px grid: its outline above that line, filled. */
const snowDown = (points: string) => `<path d="M${points}Z" fill="var(--snow)" fill-opacity=".45" stroke="none"/>`;
/** A measuring stake on the peak (#241): drawn on the top's icons when a station measured it. */
export const STAKE_ON_PEAK = '<path d="M10 5.5V1M10 2h1.7M10 3.7h1.2" stroke-width="1.3"/>';

/** A star, for a favourite spot (#268): outline, or filled in the text's colour. */
const STAR = 'M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8Z';

// The lift and the piste, drawn bare and again with a ✓ or ✕ in a corner (#255).
const LIFT = '<path d="M1.5 3.5l21 3.5"/><path d="M12 5.3V9.5"/><rect x="6" y="9.5" width="12" height="11" rx="2.5"/><path d="M6 14.5h12"/>';
const PISTE = '<path d="M1.5 20.5 9.5 5l5 7.5 2.5-3.5 5.5 11.5Z"/><path d="M8.5 17l2.4-2.4 2.4 1.8 2.4-2.4"/>';

/**
 * Line icons on a 24 px grid (design round 4), in the text's colour; colour only where it means something:
 * the sun, cold or thaw, snow, no dogs.
 */
const PATHS = {
  lift: LIFT,
  splitboard: '<rect x="2.5" y="9.5" width="19" height="5.5" rx="2.75" transform="rotate(-25 12 12)"/><path d="M8 14l1.2 2M14.4 11l1.2 2"/>',
  dog: '<ellipse cx="12" cy="16" rx="4.6" ry="3.6"/><circle cx="5.6" cy="10.6" r="1.8"/><circle cx="9.6" cy="6.6" r="1.8"/><circle cx="14.4" cy="6.6" r="1.8"/><circle cx="18.4" cy="10.6" r="1.8"/>',
  piste: PISTE,
  sun: `<circle cx="12" cy="12" r="4.2" fill="var(--sun)" stroke="var(--sun)"/><path d="${rays(12, 12, 4.2)}" stroke="var(--sun)"/>`,
  partly: `<circle cx="9" cy="9" r="3.4" fill="var(--sun)" stroke="var(--sun)"/><path d="${rays(9, 9, 3.4)}" stroke="var(--sun)"/><path d="${cloud(2, 1)}" fill="var(--card)"/>`,
  cloudy: `<path d="${cloud(0, -1)}"/><path d="M4 21h16" opacity=".5"/>`,
  // Above the clouds (#264): the sun over a wide bank of cloud, the box's lower part, its lower rays behind it.
  'above-clouds': `<circle cx="12" cy="8" r="3.2" fill="var(--sun)" stroke="var(--sun)"/><path d="${rays(12, 8, 3.2)}" stroke="var(--sun)"/><path d="M2 20V17.5A3.5 3.5 0 0 1 7.5 14.6A6 6 0 0 1 15.8 14.4A4 4 0 0 1 22 17.5V20Z" fill="var(--card)"/>`,
  snowing: `<path d="${cloud(0, -5)}"/><g stroke="var(--snow)" stroke-width="1.5"><path d="M8 17v4M6.3 18l3.4 2M6.3 20l3.4-2"/><path d="M15.5 17v4M13.8 18l3.4 2M13.8 20l3.4-2"/></g>`,
  rain: `<path d="${cloud(0, -4)}"/><path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3" stroke="var(--snow)"/>`,
  calm: '<path d="M4 12h12"/>',
  breeze: '<path d="M3 9h10a2.5 2.5 0 1 0-2.5-2.5M3 14h14a2.5 2.5 0 1 1-2.5 2.5"/>',
  strong: '<path d="M3 7h10a2.5 2.5 0 1 0-2.5-2.5M3 12h16a2.5 2.5 0 1 0-2.5-2.5M3 17h12a2.5 2.5 0 1 1-2.5 2.5"/>',
  gust: '<path d="M3 12h11a2.5 2.5 0 1 0-2.5-2.5M3 16h7"/><path d="M17 14l2-5 2 5" stroke="var(--medium)"/>',
  temp: '<path d="M10 4a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0Z"/><circle cx="12" cy="17" r="1.6" fill="currentColor"/><path d="M12 8v8"/>',
  cold: '<g stroke="var(--cold)"><path d="M10 4a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0Z"/><circle cx="12" cy="17" r="1.6" fill="var(--cold)"/><path d="M12 13v3"/></g>',
  thaw: '<g stroke="var(--warm)"><path d="M10 4a2 2 0 0 1 4 0v9.5a4 4 0 1 1-4 0Z"/><circle cx="12" cy="17" r="1.6" fill="var(--warm)"/><path d="M12 6v10"/><path d="M19 15c0 1.5-1 2.5-2 2.5S15 16.5 15 15s2-3.5 2-3.5 2 2 2 3.5Z"/></g>',
  fresh: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" stroke="var(--snow)"/>',
  light: '<path d="M18 4C9 5 5 11 6 20M18 4c-1 7-5 11-12 12M10 12l4-1" stroke="var(--snow)"/>',
  crust: '<path d="M3 15h18M3 19h18" opacity=".5"/><path d="M3 11l4 1 3-2 4 2 3-1 4 1"/><path d="M11 11l1 3-2 2" opacity=".7"/>',
  loaded: '<path d="M3 15h18M3 19h18" opacity=".5"/><path d="M3 11l4 1 3-2 4 2 3-1 4 1" stroke="var(--medium)"/><path d="M12 3v5M9.8 4.2l4.4 2.6M9.8 6.8l4.4-2.6" stroke="var(--snow)"/>',
  // The snow at the base (#231): a hut at the mountain's foot.
  base: '<path d="M3 16.5 10 5.5l3.5 5 2.5-3 5.5 9" opacity=".5"/><path d="M2 20.5h20"/><path d="M6 20.5V17l3-2.5 3 2.5v3.5"/>',
  // The snow at the top (#241): the base icon with its summits drawn, the hut grey.
  top: `${MOUNTAIN}${HUT}${SUMMITS}`,
  'top-measured': `${MOUNTAIN}${HUT}${SUMMITS}${STAKE_ON_PEAK}`,
  // The snowpack mark (#241): the top's mountain, its snow down to the hut (enough), halfway (thin) or none
  // (too thin), a ✓ ! ✕ in the corner.
  'mark-enough': `${snowDown('3.64 15.5 10 5.5l3.5 5 2.5-3 4.89 8')}${MOUNTAIN}${HUT}<path d="M17.6 3.4l1.7 1.7L23 1.4" stroke="var(--high)"/>`,
  'mark-thin': `${snowDown('6.18 11.5 10 5.5l3.5 5 2.5-3 2.44 4')}${MOUNTAIN}${HUT}<path d="M21 .9v3.6M21 6.6v.2" stroke="var(--medium)"/>`,
  'mark-out': `${MOUNTAIN}${HUT}<path d="M18.6 1.2l3.8 3.8M22.4 1.2l-3.8 3.8" stroke="var(--low)"/>`,
  // What's open and what's closed (#255): the lift or the route with a ✓ or ✕ in a corner, as the snowpack marks draw theirs.
  'lift-open': `${LIFT}<path d="M19 19.2l1.5 1.5 2.8-3.2" stroke="var(--high)"/>`,
  'lift-closed': `${LIFT}<path d="M19.5 17.5l3.5 3.5M23 17.5l-3.5 3.5" stroke="var(--low)"/>`,
  'piste-open': `${PISTE}<path d="M17.6 3.4l1.7 1.7L23 1.4" stroke="var(--high)"/>`,
  'piste-closed': `${PISTE}<path d="M18.6 1.2l3.8 3.8M22.4 1.2l-3.8 3.8" stroke="var(--low)"/>`,
  // Untracked (#252): a slope under a smooth blanket of new snow, a sparkle over it, no track in it.
  untracked: '<path d="M2 21 21 8"/><path d="M2 17.5c6-1.8 11.5-5.6 17-11" stroke="var(--snow)"/><path d="M7 2.5v4.5M4.75 4.75h4.5" stroke="var(--snow)"/>',
  // A station's measured depth (#234): a snow stake, a pole with tick marks standing in the snow.
  stake: '<path d="M12 2.5v16"/><path d="M12 5.5h3.5M12 8.5h2.5M12 11.5h3.5M12 14.5h2.5"/><path d="M2.5 19.5c3.2-1.6 6.3-1.6 9.5-.6s6.3 1 9.5-.6" stroke="var(--snow)"/>',
  car: '<path d="M5 17H3.5v-3.5l2.5-1 3-4h6.5l3.5 4 1.5.6V17H19"/><path d="M9 17h6"/><circle cx="7" cy="17.5" r="2"/><circle cx="17" cy="17.5" r="2"/><path d="M9.6 9.5v3M6.5 12.5h12"/>',
  pin: '<path d="M12 21s-6.5-6.4-6.5-11a6.5 6.5 0 0 1 13 0c0 4.6-6.5 11-6.5 11Z"/><circle cx="12" cy="10" r="2.3"/>',
  dot: '<circle cx="12" cy="12" r="2.2"/>',
  // Best's welcome card (#224): notifications, and the page added to the home screen.
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15Z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  addhome: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/>',
  // Your spots (#268): a star to add a spot, filled once it's yours; three dots for More's tab.
  star: `<path d="${STAR}"/>`,
  starred: `<path d="${STAR}" fill="currentColor"/>`,
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
  avalanche: '<path d="M12 2.5 22 20.5H2Z"/><path d="M12 9v5M12 17v.3"/>',
  // The tours map's loop row (#365): download a GPX, get it on a watch, ridden it, report a problem.
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
  watch: '<rect x="7" y="6.5" width="10" height="11" rx="3"/><path d="M9 6.5 9.5 3h5l.5 3.5M9 17.5l.5 3.5h5l.5-3.5M12 9.5V12l1.5 1.5"/>',
  tick: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  flag: '<path d="M6 21V4"/><path d="M6 4.5h11l-2.5 4 2.5 4H6"/>',
  // The bulletin's avalanche problems (#186): our own drawings, a slope with what's on it.
  'p-new_snow': '<path d="M2 21 22 10"/><path d="M8 3v8M4.5 5l7 4M4.5 9l7-4" stroke="var(--snow)"/>',
  'p-wind_slab': '<path d="M2 21 22 10"/><path d="M9.5 17.2l9-4.9 1 1.8-9 4.9Z" fill="currentColor"/><path d="M2 5h8a2 2 0 1 0-2-2M2 9h6"/>',
  'p-persistent_weak_layers': '<path d="M3 6h18M3 18h18"/><path d="M3 12h18" stroke="var(--medium)" stroke-dasharray="2 2.5"/>',
  'p-wet_snow': '<path d="M2 21 22 10"/><path d="M8 2.5c-2.5 3.5-3.5 5-3.5 6.5a3.5 3.5 0 0 0 7 0c0-1.5-1-3-3.5-6.5Z" stroke="var(--snow)"/>',
  'p-gliding_snow': '<path d="M2 21 22 10"/><path d="M2 17.5l8-4.4M13 11.4l9-5" stroke-width="2.4"/><path d="M10 13.1l1.5 2.2" opacity=".7"/>',
  'p-cornices': '<path d="M3 21V9h10c4 0 7 1.5 7 4h-7"/><path d="M13 13l2 8"/>',
};
export type Icon = keyof typeof PATHS;

/**
 * An icon; decorative, as the words next to it say the same. Its kind is prefixed (`ico-snow`), so it never
 * meets a rule for something else of that name (a bare "snow" drew as the Snow card, #174 review).
 */
export const icon = (kind: Icon, size = 20) =>
  `<svg class="ico ico-${kind}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[kind]}</svg>`;

/**
 * The avalanche level as a triangle in its EAWS colour with the number; "?" when the level isn't known, "–"
 * without a bulletin. `stale`: an out-of-date run's level, drawn grey and unfilled, never as today's (#175 review).
 */
export function avalancheMark(level: AvalancheLevel, size = 24, stale = false): string {
  const n = typeof level === 'number' ? level : null;
  const fill = n === null || stale ? 'none' : `var(--av${n})`;
  const text = n ?? (level === null ? '–' : '?');
  return `<svg class="ava" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5 22 20.5H2Z" fill="${fill}" stroke="${fill === 'none' ? 'var(--muted)' : fill}" stroke-width="1.7" stroke-linejoin="round"/><text x="12" y="18" text-anchor="middle" class="${fill === 'none' ? 'plain' : n! >= 4 ? 'on-dark' : 'on-light'}">${text}</text></svg>`;
}

/** The reasons scoring gives when what's open puts a resort out or leaves it without a lift (carried or not). */
const OPEN_GATES = [OPEN_WORDS.noTopLift, OPEN_WORDS.noLifts, OPEN_WORDS.closed];

/**
 * A reason's icon. A safety note is always the avalanche line, whatever its words (#175 review: "considerable
 * danger: choose low-angle terrain" got a plain dot); otherwise from its words, a plain dot when unknown.
 */
export function reasonIcon(reason: string, safety = false): Icon {
  if (safety || /avalanche|danger/i.test(reason)) return 'avalanche';
  // What's open (#255): the untracked bonus its own icon, the gate and the "km open" size the lift's. Piste's size without a status ("12 km of pistes") isn't one.
  if (isUntrackedReason(reason)) return 'untracked';
  if (OPEN_GATES.some((w) => reason.startsWith(w)) || /\bkm open\b/.test(reason)) return 'lift';
  // The snow at the top (#241): the top's icon, with the stake when a station's reading it runs forward from.
  if (TOP_DEPTH_WORDS.test(reason)) return /run forward from/.test(reason) ? 'top-measured' : 'top';
  if (/drive|from home/i.test(reason)) return 'car';
  // "a weekday: fewer people on the fresh snow" is about the crowd, not the snow: the rest (#255).
  if (/weekday/i.test(reason)) return 'dot';
  // Lift powder's light ("clear", "overcast, flat light") is the sky too, so it joins the weather group (#255), as
  // does "above the clouds" (#264).
  if (reason === ABOVE_THE_CLOUDS || /sun|cloud|calm|visib|^clear$|overcast|flat light/i.test(reason)) return 'sun';
  if (/wind|gust/i.test(reason)) return 'breeze';
  // A crust as the icon row draws it (#175 review), before the cold.
  if (/crust/i.test(reason)) return 'crust';
  if (/°C|cold|warm|frozen|soft|icy|temperature/i.test(reason)) return 'temp';
  // The surface ("surface: old") is the snow's, as the new snow is (#255).
  if (/snow|cm|powder|depth|surface/i.test(reason)) return 'fresh';
  return 'dot';
}
/** The icon of a score's reason `i`: its safety notes are the avalanche line. */
export const reasonIconOf = (s: Score, i: number) => reasonIcon(s.reasons[i]!, isSafetyNote(s, i));

/** The groups an opened card lists its lines in (#255), top to bottom. */
const GROUPS = ['safety', 'snow', 'weather', 'lifts', 'rest'] as const;
type Group = (typeof GROUPS)[number];

/** The group of a line, from its icon: the one classifier, so a line's picture and its place agree. Any other icon is the rest. */
const GROUP_OF: Partial<Record<Icon, Group>> = {
  avalanche: 'safety',
  top: 'snow',
  'top-measured': 'snow',
  base: 'snow',
  fresh: 'snow',
  light: 'snow',
  crust: 'snow',
  loaded: 'snow',
  stake: 'snow',
  sun: 'weather',
  breeze: 'weather',
  temp: 'weather',
  lift: 'lifts',
  untracked: 'lifts',
};

/** A line of an opened card: its icon, its html and a class (muted). */
export interface Line {
  kind: Icon;
  html: string;
  cls?: string;
  /** A rule that put the spot out (#255 review): it leads the card, above the groups, whatever its icon. */
  lead?: boolean;
}

/** A line as a list item; the kind is on the icon only, so it can't meet another rule (#174 review). */
export const lineItem = ({ kind, html, cls }: Line) => `<li${cls ? ` class="${cls}"` : ''}>${icon(kind, 18)}<span>${html}</span></li>`;

/**
 * An opened card's lines in groups (#255), one list under the other: safety, snow, weather, lifts, the rest,
 * each in the order given. `lifts` (the lift block, `liftBlock`) ends the lifts group, or stands in its place
 * when no line is a lift's. A group without lines is left out.
 */
export function groupedLines(lines: Line[], lifts = ''): string {
  const list = (items: Line[]) => (items.length ? `<ul class="reasons icons">${items.map(lineItem).join('')}</ul>` : '');
  // The rules that put the spot out first, in their own list: why it's out is what a near miss needs most (#225).
  const lead = list(lines.filter((l) => l.lead));
  const rest = lines.filter((l) => !l.lead);
  return lead + GROUPS.map((g) => `${list(rest.filter((l) => (GROUP_OF[l.kind] ?? 'rest') === g))}${g === 'lifts' ? lifts : ''}`).join('');
}

/**
 * The score as a gauge: a 270° arc filled to the score, green from `WORTH_GOING_FROM` (marked by a tick),
 * tan below it, the number in the middle. `stale`: an out-of-date run, never shown as worth going, so no
 * green (#175 review). `out`: a near miss, pale, filled to the score it would have had. One picture for
 * every score on the page (#175 feedback). Named for screen readers.
 */
export function gauge(score: number, size: number, stale = false, out = false): string {
  const r = 34;
  const c = 2 * Math.PI * r;
  const arc = c * 0.75;
  const angle = ((135 + (270 * WORTH_GOING_FROM) / 100) * Math.PI) / 180;
  const at = (radius: number) => `${round(42 + radius * Math.cos(angle))} ${round(42 + radius * Math.sin(angle))}`;
  const colour = stale || out ? 'var(--muted)' : score >= WORTH_GOING_FROM ? 'var(--high)' : 'var(--accent)';
  const ring = (stroke: string, length: number) =>
    `<circle cx="42" cy="42" r="${r}" fill="none" stroke="${stroke}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${round(length)} ${round(c)}" transform="rotate(135 42 42)"${out && stroke === colour ? ' opacity=".45"' : ''}/>`;
  const label = `${out ? `would score ${score}` : `score ${score} of 100`}${stale ? ', not current' : ''}`;
  return `<svg class="gauge${out ? ' out' : ''}" width="${size}" height="${size}" viewBox="0 0 84 84" role="img" aria-label="${label}">${ring('var(--track)', arc)}${
    score > 0 ? ring(colour, (arc * Math.min(score, 100)) / 100) : ''
  }<path d="M${at(27)}L${at(41)}" stroke="${stale ? 'var(--muted)' : 'var(--high)'}" stroke-width="2.5"/><text x="42" y="50" text-anchor="middle">${score}</text></svg>`;
}

/** Confidence as three dots, as many filled as it's sure (#174 review: no word next to them); named for screen readers. */
export const confidenceDots = (c: Confidence) => {
  const filled = { low: 1, medium: 2, high: 3 }[c];
  return `<span class="dots3 ${c}" role="img" aria-label="${c} confidence">${[1, 2, 3].map((i) => (i <= filled ? '<i class="on"></i>' : '<i></i>')).join('')}</span>`;
};

/** One fact as a chip: its icon (or mark) and its number. */
export interface Chip {
  mark: string;
  value: string;
  /** The number's unit, small after it: "cm" on every snow number, "km/h", "mm" (#234). Absent: none shown. */
  unit?: string;
  /** What a screen reader hears. */
  said: string;
  /** Not today's: a lift status carried from an earlier day (#252), drawn grey. */
  stale?: boolean;
}

/** A fact's icon size on a chip, px: seven still fit one phone line with the 11 px text (#234, #239). */
const CHIP_ICON = 24;

/** The sky's icon from cloud % (design round 4): sunny under 25, some cloud to 60, cloudy above. Runs from before #264. */
const SKY = { sunUnder: 25, cloudyOver: 60 };
/** The sky's icon from the share of sun on the sunniest stretch (#264): sunny from 75, some cloud from 40, cloudy below. */
const SUN_SKY = { sunFrom: 75, partlyFrom: 40 };
/** Wind (km/h): calm under 20, a breeze to 40, strong above; gusts from 50 get their own icon. */
const WIND = { calmUnder: 20, strongOver: 40, gustFrom: 50 };
/** Temperature (°C): very cold under −10, thaw above 0. */
const TEMP = { coldUnder: -10, thawOver: 0 };
/** What falls in the day: snowing from 1 cm, rain from 1 mm. */
const FALLS = { snowFromCm: 1, rainFromMm: 1 };

/** °C rounded first, then signed: −0.3 is "0°", never "−0°" (#175 review). */
const deg = (c: number) => {
  const r = Math.round(c);
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r)}°`;
};
/** A local hour (10.5 is 10:30) as whole hours and minutes, rounded to the minute. */
const clock = (hour: number) => {
  const m = Math.round(hour * 60);
  return { h: Math.floor(m / 60), m: m % 60 };
};
const mm = (m: number) => String(m).padStart(2, '0');
/** In full for a screen reader: "10:00". */
const fullTime = (t: { h: number; m: number }) => `${t.h}:${mm(t.m)}`;

/** Hours as h:mm, rounded to whole minutes first: 1.995 h is "2:00", never "1:60" (#175 review). */
const hm = (hours: number) => {
  const m = Math.round(hours * 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
};

/**
 * The snow at the base as a chip (#231, ADR 0016): approximate, so "~" on the number and "about" in the words,
 * with how far down the day's new snow falls when it snows. Where a station anchors the base (#234, ADR 0017):
 * our depth run forward from its reading, so a later day counts the forecast's snow, with no "~", a small snow
 * stake by the base's icon, and the reading, its station, day and source in the words. A check or a reading far
 * from our model leaves the chip as it is; the opened card says it (`readingNotes`).
 */
const STATE_WORDS: Record<DepthState, string> = { enough: 'enough snow', thin: 'thin snow, the meadows or the runs only', out: 'too thin to ride' };

/**
 * The snowpack mark (#241): whether the snow at the top is enough on the spot's ground (`SnowFacts.depthState`,
 * the ground rule's own judgement), drawn as the mountain's snow, and that depth under it: "~" from our model,
 * plain with a stake on the peak where a station's reading anchors the top (#234). Absent before #241's runs.
 */
const markChip = (snow: SnowFacts, top?: StationNote): Chip | null => {
  if (snow.depthState === undefined || snow.depthCm === undefined) return null;
  const measured = top?.anchored === true;
  const kind: Icon = `mark-${snow.depthState}`;
  return {
    mark: measured ? icon(kind, CHIP_ICON).replace('</svg>', `${STAKE_ON_PEAK}</svg>`) : icon(kind, CHIP_ICON),
    value: measured ? `${snow.depthCm}` : `~${snow.depthCm}`,
    unit: 'cm',
    said: `${STATE_WORDS[snow.depthState]}: ${measured ? '' : 'about '}${snow.depthCm} cm at the top${
      measured ? `, run forward from ${top.name}’s ${top.depthCm} cm, ${readingDay(top.at)} (${SOURCE_LABELS[top.source]})` : ''
    }`,
  };
};

type Sky = 'sun' | 'partly' | 'cloudy' | 'above-clouds';
const SKY_WORDS: Record<Sky, string> = { sun: 'sunny', partly: 'some cloud', cloudy: 'cloudy', 'above-clouds': 'sunny above the clouds' };

/** The sky's icon: from the share of sun (`sun`, #264) where the run has it, else from the daytime's cloud; null without either. */
function skyKind(f: DayFacts, sun: number | null): Sky | null {
  if (sun !== null) {
    if (f.aboveClouds) return 'above-clouds';
    return sun >= SUN_SKY.sunFrom ? 'sun' : sun >= SUN_SKY.partlyFrom ? 'partly' : 'cloudy';
  }
  if (f.cloudPct === null) return null;
  return f.cloudPct < SKY.sunUnder ? 'sun' : f.cloudPct <= SKY.cloudyOver ? 'partly' : 'cloudy';
}

/**
 * The sky as a chip: from the share of sun on the sunniest stretch (#264, `sunPct`), its own icon above the clouds;
 * a run from before it from the daytime's cloud. A sunny or partly sunny day shows its sunniest hours, a cloudy one
 * its figure. null without either.
 */
function skyChip(f: DayFacts): Chip | null {
  const sun = typeof f.sunPct === 'number' ? f.sunPct : null;
  const kind = skyKind(f, sun);
  if (kind === null) return null;
  const mark = icon(kind, CHIP_ICON);
  if (kind !== 'cloudy' && f.sunFrom !== null && f.sunTo !== null) {
    const [from, to] = [clock(f.sunFrom), clock(f.sunTo)];
    // Whole hours on the chip, so it fits its column (#234): each end to the nearest, never more than half an
    // hour off, so the window isn't stretched (#238 review): "11–14" for 10:30–13:45, one hour when both meet.
    const [a, b] = [Math.round(f.sunFrom), Math.round(f.sunTo)];
    return { mark, value: a === b ? `${a}` : `${a}–${b}`, said: `${SKY_WORDS[kind]}, sunniest ${fullTime(from)}–${fullTime(to)}` };
  }
  if (sun !== null) return { mark, value: `${sun}%`, said: kind === 'above-clouds' ? SKY_WORDS[kind] : `${SKY_WORDS[kind]}, ${sun}% sun` };
  return { mark, value: `${f.cloudPct}%`, said: `${SKY_WORDS[kind]}, ${f.cloudPct}% cloud` };
}

/**
 * The snow at the bottom in words, for the opened card (#231, #241): "~20 cm at the bottom, 690 m", or where a
 * station anchors it, "20 cm at the bottom, 690 m: run forward from Harrachov’s 14 cm, Wed 9 Dec (ČHMÚ)".
 */
export function bottomWords(b: BaseFacts, measured?: StationNote): string {
  if (measured?.anchored) {
    return `${b.depthCm} cm at the bottom, ${b.heightM} m: run forward from ${measured.name}’s ${measured.depthCm} cm, ${readingDay(measured.at)} (${SOURCE_LABELS[measured.source]})`;
  }
  return `~${b.depthCm} cm at the bottom, ${b.heightM} m${b.snowFromM !== undefined ? `, snow down to ~${b.snowFromM} m` : ''}`;
}

/**
 * A day's facts as chips, in the agreed order (#241): the avalanche level first, then the sky (or what falls),
 * the fresh snow on the score's side, the wind, the temperature, the snowpack mark with the top's depth, the
 * drive. A fact the day hasn't got is left out; the bottom's snow is in the opened card (`bottomWords`).
 * `stale`: why the level isn't current ("not current", or an expired bulletin, #186): drawn grey, said so.
 * `notOutYet`: the day's bulletin isn't out yet (#206), said so; `noLevel`: it's out but gives no level (#222), said so.
 * `topReading`: the top station's reading (#234), its stake on the mark when it anchors. `mark`: false in piste
 * mode, where depth isn't scored (resorts make their own snow). `open` (#252): the lift chip in the mark's place
 * (`liftChip`) and the routes chip after it (`routesChip`, #255); `temperature: false` leaves the temperature out (piste).
 */
export function factChips(
  level: AvalancheLevel,
  f: DayFacts | undefined,
  snow: SnowFacts | undefined,
  driveHours: number | undefined,
  stale: string | null = null,
  notOutYet = false,
  noLevel = false,
  topReading?: StationNote,
  mark = true,
  open: { lift?: Chip | null; routes?: Chip | null; temperature?: boolean } = {},
): Chip[] {
  const n = typeof level === 'number' ? level : null;
  const missing = notOutYet ? 'avalanche level not out yet' : noLevel ? 'avalanche level not given yet' : 'avalanche level not available';
  const ico = (kind: Icon) => icon(kind, CHIP_ICON);
  // The level is in the triangle; nothing under it (#175 review: not twice).
  const chips: Chip[] = [{ mark: avalancheMark(level, CHIP_ICON, stale !== null), value: '', said: `${n === null ? missing : `avalanche danger ${n}`}${stale ? `, ${stale}` : ''}` }];
  if (f) {
    if ((f.snowingCm ?? 0) >= FALLS.snowFromCm) chips.push({ mark: ico('snowing'), value: `${Math.round(f.snowingCm!)}`, unit: 'cm', said: `snowing, ${Math.round(f.snowingCm!)} cm in the day` });
    else if ((f.rainMm ?? 0) >= FALLS.rainFromMm) chips.push({ mark: ico('rain'), value: `${Math.round(f.rainMm!)}`, unit: 'mm', said: `rain, ${Math.round(f.rainMm!)} mm` });
    else {
      const sky = skyChip(f);
      if (sky) chips.push(sky);
    }
  }
  if (snow) {
    // A loaded crust first: an avalanche warning sign (#177 review), never hidden behind the fresh snow.
    if (snow.newSnowOnCrust) chips.push({ mark: ico('loaded'), value: `${snow.freshCm}`, unit: 'cm', said: `${snow.freshCm} cm of new snow on a crust: poor bonding` });
    else if (snow.freshCm > 0) chips.push({ mark: ico(snow.quality === 'light' ? 'light' : 'fresh'), value: `${snow.freshCm}`, unit: 'cm', said: `${snow.freshCm} cm fresh${snow.quality ? `, ${snow.quality}` : ''}` });
    else if (snow.crust || snow.rainOnSnow) chips.push({ mark: ico('crust'), value: '', said: 'a crust on top' });
  }
  if (f) {
    if (f.windKmh !== null) {
      const gusty = f.gustKmh !== null && f.gustKmh >= WIND.gustFrom;
      const kind: Icon = gusty ? 'gust' : f.windKmh < WIND.calmUnder ? 'calm' : f.windKmh <= WIND.strongOver ? 'breeze' : 'strong';
      const value = gusty ? f.gustKmh! : f.windKmh;
      chips.push({ mark: ico(kind), value: String(value), unit: 'km/h', said: gusty ? `gusts ${value} km/h` : `wind ${value} km/h` });
    }
    if (open.temperature !== false && f.tempMinC !== null && f.tempMaxC !== null) {
      const kind: Icon = f.tempMinC < TEMP.coldUnder ? 'cold' : f.tempMaxC > TEMP.thawOver ? 'thaw' : 'temp';
      chips.push({ mark: ico(kind), value: deg(f.tempMinC), said: `${Math.round(f.tempMinC)} to ${Math.round(f.tempMaxC)} °C` });
    }
  }
  const depth = mark && snow ? markChip(snow, topReading) : (open.lift ?? null);
  if (depth) chips.push(depth);
  if (open.routes) chips.push(open.routes);
  if (driveHours !== undefined) chips.push({ mark: ico('car'), value: hm(driveHours), said: `${hm(driveHours).replace(':', ' h ')} min drive` });
  return chips;
}

/**
 * A score's chips from the view: its spot's facts that day, the snow of the side it's for (`Score.side`;
 * a score without one reads `flat`, then any side), the user's drive. Empty facts (a run before #176): only
 * the avalanche chip, and the reasons carry the rest.
 */
export function chipsFor(s: Score, v: Pick<LatestView, 'facts' | 'driveHours' | 'avalanche' | 'stations' | 'liftStatus'> & { outOfDate?: boolean }): Chip[] {
  const f = v.facts?.[s.spotId]?.[s.date];
  const snow = f ? (f.snow[s.side ?? 'flat'] ?? Object.values(f.snow)[0]) : undefined;
  // What's open (#252): piste's lift and routes chips from the day's status, and no temperature, to keep its row light (#255).
  const day = s.mode === 'piste' ? statusOn(v.liftStatus?.[s.spotId], s.date) : null;
  // Not out yet, or out with no level (#222), as the score's own avalanche line says (#206 review), so the chip never disagrees with it.
  return factChips(
    s.avalancheLevel,
    f,
    snow,
    v.driveHours?.[s.spotId],
    levelStale(s, v),
    s.reasons.some(isNotOutYetNote),
    s.reasons.some(isNoLevelNote),
    v.stations?.[s.spotId]?.top,
    s.mode !== 'piste',
    { lift: day && liftChip(day), routes: day && routesChip(day), temperature: s.mode !== 'piste' },
  );
}

/**
 * Piste's lift chip (#252), in the snowpack mark's place: the lift icon and the lifts open of all ("4/9", #255);
 * grey when the status is carried from an earlier day, which the words say.
 */
export function liftChip(day: DayLiftStatus): Chip {
  const { lifts } = day.status;
  return {
    mark: icon('lift', CHIP_ICON),
    value: `${lifts.open}/${lifts.total}`,
    said: `${lifts.open} of ${lifts.total} lifts open (LiftRadar)${carriedSaid(day)}`,
    ...(day.carried && { stale: true }),
  };
}

/** What a carried status's chip says after its source: the day it's from; nothing for today's. */
const carriedSaid = (day: DayLiftStatus) => (day.carried ? `, ${statusOfWords(day.status)}` : '');

/**
 * Piste's routes chip (#255), after the lift chip: the piste icon and the km open ("2.1" km), or, when LiftRadar
 * gives no km, the routes open of all ("1/5"); grey when carried, as the lift chip.
 */
export function routesChip(day: DayLiftStatus): Chip {
  const { routes } = day.status;
  const km = routes.openKm;
  const of = routes.totalKm === null ? ' km' : ` of ${routes.totalKm} km`;
  return {
    mark: icon('piste', CHIP_ICON),
    value: km === null ? `${routes.open}/${routes.total}` : `${km}`,
    ...(km !== null && { unit: 'km' }),
    said: `${km === null ? `${routes.open} of ${routes.total} routes open` : `${km}${of} of pistes open`} (LiftRadar)${carriedSaid(day)}`,
    ...(day.carried && { stale: true }),
  };
}

/**
 * What's open, for an opened card in every mode (#252), on the day the score is for: the counts ("Lifts 4/9 ·
 * routes 3/17", with the day it's from when carried), the open lifts and routes by name, then the closed ones
 * muted, then the source linked with the resort's report time. Empty without a status that day.
 */
export function liftBlock(s: Pick<Score, 'spotId' | 'date'>, v: Pick<LatestView, 'liftStatus'>): string {
  const day = statusOn(v.liftStatus?.[s.spotId], s.date);
  if (!day) return '';
  const { lifts, routes } = day.status;
  const item = (kind: Icon, html: string, muted = false) => lineItem({ kind, html, ...(muted && { cls: 'muted' }) });
  const names = (xs: { name: string }[]) => esc(xs.map((x) => x.name).join(', '));
  const carried = day.carried ? ` <span class="muted">(${esc(statusOfWords(day.status))})</span>` : '';
  const by = (open: boolean) => [
    ...(lifts.list.some((l) => l.open === open) ? [item(open ? 'lift-open' : 'lift-closed', names(lifts.list.filter((l) => l.open === open)), !open)] : []),
    ...(routes.list.some((r) => r.open === open) ? [item(open ? 'piste-open' : 'piste-closed', names(routes.list.filter((r) => r.open === open)), !open)] : []),
  ];
  // LiftRadar, then the sources its licence asks to credit with a link (#252 review): the resort's site, Intermaps, OpenStreetMap.
  const link = (href: string, text: string) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`;
  const credits = day.status.credits?.length ? ` · data: ${day.status.credits.map((u) => link(u, creditHost(u))).join(', ')}` : '';
  const source = item('dot', `${link(LIFTRADAR_URL, `${reportWords(day.status)} ↗`)}${credits}`, true);
  return `<ul class="reasons icons lifts">${[item('lift', `${esc(countsWords(day.status))}${carried}`), ...by(true), ...by(false), source].join('')}</ul>`;
}

/**
 * The readings an opened card lists, a line each (#234), worded as the menu bar's and the report's
 * (`measuredWords`): those that don't anchor (a check, or far from our model), and an anchoring one only
 * where its height's own line isn't on the card (#241): `lines` says which are. Piste has no top line, a run
 * from before #241 neither, so their anchored readings stay listed (#242 review).
 */
export function readingNotes(s: Pick<Score, 'spotId'>, v: Pick<LatestView, 'stations'>, lines: { top: boolean; bottom: boolean } = { top: true, bottom: true }): StationNote[] {
  const { top, base } = v.stations?.[s.spotId] ?? {};
  const shown = (n: StationNote | undefined, inLine: boolean): n is StationNote => n !== undefined && !(n.anchored && inLine);
  return [...(shown(top, lines.top) ? [top] : []), ...(shown(base, lines.bottom) ? [base] : [])];
}

/** Whether an opened card has the snow at the top as a line of its own (#241): not in piste, nor a run from before it. */
export const hasTopLine = (s: Pick<Score, 'reasons'>) => s.reasons.some((r) => TOP_DEPTH_WORDS.test(r));

/** The opened card's bottom line (#241): the snow at the spot's bottom, `bottomWords`; null without one. */
export function bottomLine(s: Pick<Score, 'spotId' | 'date'>, v: Pick<LatestView, 'facts' | 'stations'>): string | null {
  const b = v.facts?.[s.spotId]?.[s.date]?.base;
  return b ? bottomWords(b, v.stations?.[s.spotId]?.base) : null;
}

/**
 * The order an opened card lists a score's reasons in (#241), as indices: the failed rules and the safety
 * notes first, as scoring put them, then the snow at the top, then the rest; the bottom's line goes right
 * after the top's (`bottomLine`), or after the reasons when there's no top line (`hasTopLine`).
 */
export function reasonOrder(s: Pick<Score, 'reasons' | 'failedRules' | 'notes'>): number[] {
  const lead = s.failedRules + s.notes;
  const all = s.reasons.map((_, i) => i);
  const top = all.find((i) => i >= lead && TOP_DEPTH_WORDS.test(s.reasons[i]!));
  return top === undefined ? all : [...all.slice(0, lead), top, ...all.slice(lead).filter((i) => i !== top)];
}

/** The EAWS map of every service's bulletin, to read one that gives no level (#222). */
export const BULLETINS_URL = 'https://www.avalanches.org/';

/**
 * The link after a score's avalanche line (#222) when its level is 'unknown' (not loaded, not out yet, or
 * out with no level), so the bulletin's text is a tap away; empty for any other line or level. The avalanche
 * line is the first safety note: every mode notes it before anything else. Page only: the reason stays plain text.
 */
export const bulletinLink = (s: Score, i: number) =>
  s.avalancheLevel === 'unknown' && isAvalancheLine(s, i) ? ` <a href="${BULLETINS_URL}" target="_blank" rel="noopener">bulletins ↗</a>` : '';

/**
 * What follows a score's avalanche line on the page: a bulletin that rates only part of the spot's heights in
 * words (`bandWords`, #231), its "read the bulletin" the link, after the line's own marks; otherwise
 * `bulletinLink` (#222). One link on the line, never two. Empty for any other reason.
 */
export function bulletinNote(s: Score, i: number, v: Pick<LatestView, 'avalanche' | 'facts'>): string {
  const words = isAvalancheLine(s, i) ? bandWords(v.avalanche, s) : null;
  if (!words) return bulletinLink(s, i);
  const link = `<a href="${BULLETINS_URL}" target="_blank" rel="noopener">${READ_THE_BULLETIN} ↗</a>`;
  return ` <span class="muted">(${esc(words).replace(READ_THE_BULLETIN, link)})</span>`;
}

export { bandLabel };

/**
 * The slopes a problem is on, as a compass (#186): eight wedges clockwise from north at the top, the
 * problem's filled. None named: all wedges plain, and the words say so.
 */
export function aspectRose(aspects: readonly Aspect[], size = 22): string {
  const at = (deg: number, r: number) => {
    const t = ((deg - 90) * Math.PI) / 180;
    return `${round(12 + Math.cos(t) * r)} ${round(12 + Math.sin(t) * r)}`;
  };
  const wedges = ASPECTS.map((a, i) => {
    const on = aspects.includes(a);
    return `<path d="M12 12L${at(i * 45 - 22.5, 10)}A10 10 0 0 1 ${at(i * 45 + 22.5, 10)}Z" fill="${on ? 'currentColor' : 'var(--track)'}" stroke="var(--card)" stroke-width="1"/>`;
  });
  return `<svg class="rose" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${wedges.join('')}<path d="M12 .5v3" stroke="currentColor" stroke-width="1.5"/></svg>`;
}

/**
 * The bulletin's avalanche problems for a score's spot and day (#186), for an opened card: an icon each with
 * its slopes as a compass and its heights, then the bulletin's day, marked when it has ended. Empty when the
 * view has none (no bulletin, none that reach the spot, or a run before it).
 */
export function problemRow(s: Score, v: Pick<LatestView, 'avalanche'>): string {
  const problems = v.avalanche?.[s.spotId]?.[s.date]?.problems ?? [];
  if (!problems.length) return '';
  const items = problems.map((p) => {
    const band = bandLabel(p);
    return `<span class="problem" role="img" aria-label="${esc(problemWords(p))}"><span class="pics">${icon(`p-${p.type}`, CHIP_ICON)}${aspectRose(p.aspects)}</span><span class="pname">${PROBLEM_NAMES[p.type]}</span>${band ? `<b>${esc(band)}</b>` : ''}</span>`;
  });
  // Ended whatever the level: an unrated bulletin's problems end with it too (#190 review).
  const when = bulletinWords(s.date, bulletinEnded(v.avalanche, s));
  return `<div class="problems"><span class="facts">${items.join('')}</span><span class="muted when">${esc(when)}</span></div>`;
}

/** Why a score's avalanche level isn't current, or null: its bulletin has ended (#186), else the run is out of date. */
const levelStale = (s: Score, v: Pick<LatestView, 'avalanche'> & { outOfDate?: boolean }): string | null =>
  expiredWords(v.avalanche, s) ?? (v.outOfDate ? 'not current' : null);

/**
 * Chips as a row: icons and numbers, the same closed and opened (#175 feedback: opened, the reasons below
 * them are the explanation). Spans only, so it fits a `<summary>`.
 */
export const chipRow = (chips: Chip[]) =>
  `<span class="facts cols">${chips
    .map((c) => `<span class="fact${c.stale ? ' muted' : ''}" role="img" aria-label="${esc(c.said)}">${c.mark}${c.value ? chipValue(c) : ''}</span>`)
    .join('')}</span>`;

/**
 * A score's avalanche level alone (#268), drawn and said as its chip row's first chip (`chipsFor`): grey and said
 * so when its bulletin has ended or the run is out of date. For a row that leads with its day.
 */
export function levelMark(s: Score, v: Parameters<typeof chipsFor>[1]): string {
  const [level] = chipsFor(s, v);
  return `<span class="lvl" role="img" aria-label="${esc(level!.said)}">${level!.mark}</span>`;
}

/** A chip's number, its unit small after it on the same line (#234). */
const chipValue = (c: Chip) => (c.unit ? `<span class="num"><b>${esc(c.value)}</b><small>${esc(c.unit)}</small></span>` : `<b>${esc(c.value)}</b>`);

/** Snow bars (design round 4, 3A): a 0–`SNOW_SCALE_CM` cm scale; deeper bars stop at the top. */
export const SNOW_SCALE_CM = 50;

/** A shared stripe for plan ahead, defined once in the page and used by every striped bar. */
export const STRIPES =
  '<svg width="0" height="0" class="defs" aria-hidden="true"><defs><pattern id="plan" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="var(--snow)" opacity=".25"/><rect width="2.2" height="5" fill="var(--snow)" opacity=".85"/></pattern></defs></svg>';

/** A bar's fill: solid for the forecast, striped for plan ahead. */
export const barFill = (plan: boolean) => (plan ? 'url(#plan)' : 'var(--snow)');

/**
 * Captioned bars on one cm scale, for an opened Snow card: a bar per model (forecast), or the runs' low,
 * likely and high (plan ahead, striped). The figures are in the captions, so the drawing is hidden from
 * screen readers.
 */
export function captionedBars(items: { label: string; cm: number }[], plan: boolean, scaleCm = SNOW_SCALE_CM): string {
  const { w, h, slot, y } = barsFrame(items.length, scaleCm);
  const bars = items.map(({ label, cm }, k) => {
    const x = round(slot * k + slot / 2 - 18);
    return `<rect x="${x}" y="${y(cm)}" width="36" height="${round(h - y(cm))}" rx="4" fill="${barFill(plan)}"/>${barCaption(x, y(cm), h, cm, label)}`;
  });
  return `<svg class="bars" viewBox="0 -18 ${w} ${h + 38}" aria-hidden="true">${bars.join('')}</svg>`;
}

/** The captioned bars' frame: the drawing's size, a slot per bar, and a cm's height on a 0–`scaleCm` scale (deeper bars stop at the top). */
function barsFrame(count: number, scaleCm: number) {
  const w = 300;
  const h = 64;
  return { w, h, slot: w / Math.max(count, 1), y: (cm: number) => round(h - (Math.min(cm, scaleCm) / scaleCm) * (h - 6)) };
}

/** A bar's figure on top and its name under it. */
const barCaption = (x: number, top: number, h: number, cm: number, label: string) =>
  `<text x="${x + 18}" y="${round(top - 5)}" text-anchor="middle" class="fig">${cm}</text><text x="${x + 18}" y="${h + 15}" text-anchor="middle">${esc(label)}</text>`;

/** A bar as a path, rounded `top` and `bottom` (a radius each, 0 for square), so two parts can meet square. */
function barPath(x: number, y: number, w: number, h: number, top: number, bottom: number): string {
  const [rt, rb] = [Math.min(top, h / 2, w / 2), Math.min(bottom, h / 2, w / 2)].map(round) as [number, number];
  const arc = (r: number, ex: number, ey: number) => (r ? `A${r} ${r} 0 0 1 ${round(ex)} ${round(ey)}` : '');
  return (
    `M${x} ${round(y + rt)}${arc(rt, x + rt, y)}H${round(x + w - rt)}${arc(rt, x + w, y + rt)}` +
    `V${round(y + h - rb)}${arc(rb, x + w - rb, y + h)}H${round(x + rb)}${arc(rb, x, y + h - rb)}Z`
  );
}

/**
 * Stacked captioned bars for a storm (#196): each model's forecast total solid, plan ahead's likely cm on top
 * striped; rounded only at the outer ends, square where they meet. The figure on top is the whole bar's.
 */
export function stackedBars(items: { label: string; cm: number; top: number }[], scaleCm = SNOW_SCALE_CM): string {
  const { w, h, slot, y } = barsFrame(items.length, scaleCm);
  const bars = items.map(({ label, cm, top }, k) => {
    const x = round(slot * k + slot / 2 - 18);
    const [join, total] = [y(cm), y(cm + top)];
    const solid = h > join ? `<path d="${barPath(x, join, 36, round(h - join), join > total ? 0 : 4, 4)}" fill="${barFill(false)}"/>` : '';
    const striped = join > total ? `<path d="${barPath(x, total, 36, round(join - total), 4, h > join ? 0 : 4)}" fill="${barFill(true)}"/>` : '';
    return `${solid}${striped}${barCaption(x, total, h, cm + top, label)}`;
  });
  return `<svg class="bars" viewBox="0 -18 ${w} ${h + 38}" aria-hidden="true">${bars.join('')}</svg>`;
}

/** A mountain ridge behind Best's answer: a far range, snow caps, a near slope. */
export const RIDGE =
  '<svg class="ridge" viewBox="0 0 400 70" preserveAspectRatio="none" aria-hidden="true"><path d="M0 70V44l40-18 30 12 46-30 38 24 30-10 44 22 50-30 40 20 36-12 46 26v42Z" fill="var(--ridge)"/><path d="M116 8l-14 9 10 2 10-5 9 5ZM290 18l-12 8 9 1 7-4 9 3Z" fill="var(--cap)"/><path d="M0 70V58l60-14 50 10 70-18 60 16 60-10 100 16v12Z" fill="var(--card)" opacity=".7"/></svg>';
