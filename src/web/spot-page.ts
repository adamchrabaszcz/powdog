// A spot's page (#230), picked from More's "Check a spot": that spot's score in every mode on each day from
// today, excluded ones too, then its tours map (#338) and its range's snow as on Snow. A page of its own in the
// app's look, built by the Worker. Plain TypeScript, no I/O; the home script for its star (#268) and the tours map's
// module (`tours-map-script.ts`), the page reading fully without them.

import { MODE_NAME, dayLabel, localDate } from '../core/labels.ts';
import { MODES, type Mode, type Score } from '../core/scoring/index.ts';
import type { SpotDayScores, SpotView } from '../core/spot-view.ts';
import type { AvalancheRegion } from '../core/spots.ts';
import { HOME_SCRIPT, PAGE_STATUS, starButton } from './home-script.ts';
import { ZONE, esc, head, logo } from './html.ts';
import { noteMark, outOfDateWarn, reasonLines, scoreRow, staleWords } from './score-detail.ts';
import { SNOW_LEGEND, byRange, dayAxis, daysRead, rangeCard } from './snow-screen.ts';
import { CSS, SPOT_CSS } from './style.ts';
import { TOURS_MAP_PATH } from './tours-map-script.ts';
import { TOURS_MAP, toursMapConfig, toursViews } from './tours-layers.ts';
import { type Line, STRIPES, chipRow, chipsFor, groupedLines, icon, levelMark, liftBlock, problemRow } from './visuals.ts';

/**
 * Where the back link goes (#276, #375): the screen the page was opened from, a mode's (`MODES`), Best's or Your spots',
 * else the list on More.
 */
export type BackTo = Mode | 'best' | 'fav' | 'more';

const backLink = (hash: string, label: string) => `<a class="back" href="/app#${hash}">‹ ${label}</a>`;

/** The `?from` values a spot page's address may carry: every screen but More, which is what anything else means. */
const FROM: readonly BackTo[] = ['fav', 'best', ...MODES];

/** The back link for a `?from` value from the address: one of `FROM`, else More; the value itself is never written into the page. */
export const backTo = (from: string | null): BackTo => FROM.find((f) => f === from) ?? 'more';

/** Back to the screen the page was picked from. */
const BACK: Record<BackTo, string> = {
  more: backLink('more', 'More'),
  fav: backLink('fav', 'Your spots'),
  best: backLink('best', 'Best'),
  ...(Object.fromEntries(MODES.map((m) => [m, backLink(m, MODE_NAME[m])])) as Record<Mode, string>),
};

/**
 * The bar pinned to the page's top (#387), laid out as the main screens' top bar: the small logo and name where
 * they are there, home to the app; under them, where the tabs are, the way back and the spot's name small (`name`;
 * it fades in as the page's big name scrolls away, by `SPOT_CSS`, and is left out on the 404).
 */
const bar = (back: BackTo, name: string | null) =>
  `<header class="spotbar"><a class="home" href="/app">${logo(30)}<span class="name">powdog</span></a><div class="barrow">${BACK[back]}${name === null ? '' : `<span class="barname" aria-hidden="true">${esc(name)}</span>`}</div></header>`;

/**
 * The page around a spot page's content: the app's head and look, one column under the pinned bar (`name`: the
 * spot's, for the bar); the home script and the page's status line only where there's a star for them (#268), the
 * page reading fully without them.
 */
const frame = (content: string, script = false, back: BackTo = 'more', name: string | null = null) => `<!doctype html>
<html lang="en">
${head(CSS + SPOT_CSS)}
<body>
${STRIPES}
<main class="spot">
${bar(back, name)}
${content}
${script ? `${PAGE_STATUS}\n` : ''}</main>
${script ? `<script>${HOME_SCRIPT}</script>\n` : ''}</body>
</html>
`;

/**
 * A score's lines as its row would list them (`reasonLines`), marked as on the mode screens (`noteMark`): a mode the
 * spot is out of from after the rules that put it out, which its row says.
 */
const linesOf = (s: Score, v: SpotView, stale: string | null) => reasonLines(s, v, noteMark(s, v, stale), s.excluded ? s.failedRules : 0);

/**
 * A mode's row on a day (#230): the shared score row (`scoreRow`, #268); opened, only its own lines, those the
 * day's conditions don't already list (`own`). With no lines of its own, the same row that doesn't open.
 */
function modeRow(s: Score, v: SpotView, stale: string | null, own: Line[]): string {
  const row = scoreRow(s, v, stale);
  const cls = `row scored${s.excluded ? ' out' : ''}`;
  return own.length ? `<details class="${cls}"><summary>${row}</summary>${groupedLines(own, '')}</details>` : `<div class="${cls}">${row}</div>`;
}

/**
 * The side a day's chips are for, as a small tag after its day: only at a spot ridden on more than one side, from
 * the top score's `side`; empty otherwise.
 */
function sideTag(top: Score, v: SpotView): string {
  if (v.spot.exposure.length < 2 || !top.side) return '';
  return ` <span class="muted side">${esc(top.side === 'flat' ? 'open slopes' : `${top.side} side`)}</span>`;
}

/**
 * The day's conditions, once: its day as icons from its best mode's score; opened, the lines every scored mode
 * lists that day (`common`, in the best mode's order and marks) and what's open at the resort, the bulletin's
 * problems first, as an opened mode card shows them; the level stays on the icons. Nothing to open: the icons alone.
 */
function dayInfo(top: Score, v: SpotView, common: Line[]): string {
  const chips = chipRow(chipsFor(top, v));
  const problems = problemRow(top, v);
  const lifts = liftBlock(top, v);
  if (!problems && !common.length && !lifts) return chips;
  return `<details class="dayinfo"><summary>${chips}</summary>${problems}${groupedLines(common, lifts)}</details>`;
}

/**
 * A day as a card: its conditions once, from its best mode's score (the first, as `spotView` orders them), then a
 * row per mode, best first, each opening only on its own lines. A line is the day's when every mode lists it.
 */
function dayCard(d: SpotDayScores, v: SpotView, stale: string | null): string {
  const top = d.scores[0]!;
  const lines = d.scores.map((s) => linesOf(s, v, stale));
  const everyMode = (l: Line) => lines.every((ls) => ls.some((x) => x.html === l.html));
  const common = lines[0]!.filter(everyMode);
  const shared = new Set(common.map((l) => l.html));
  const rows = d.scores.map((s, i) => modeRow(s, v, stale, lines[i]!.filter((l) => !shared.has(l.html)))).join('');
  return `<section class="card day" id="${esc(d.date)}"><h2 class="kicker"><span>${esc(dayLabel(d.date))}${sideTag(top, v)}</span></h2>${dayInfo(top, v, common)}<div class="sub">${rows}</div></section>`;
}

/**
 * The range's snow: its card from Snow, with the day axis and the legend, when Snow has one; else a line. An
 * out-of-date run carries no snowfalls, so then it never says "no big snowfall" (#164 review).
 */
function rangeSnow(v: SpotView, today: string): string {
  const r = byRange(v).find((x) => x.range === v.spot.range);
  if (r) return `<div class="spotsnow">${dayAxis(today)}${rangeCard(r, v, today, daysRead(v, today))}${SNOW_LEGEND}</div>`;
  return `<p class="card">${v.outOfDate ? 'The forecast’s snowfalls aren’t shown.' : `No big snowfall coming in ${esc(v.spot.range)}.`}</p>`;
}

/**
 * What the Worker knows of a spot's tours map without reading its file (#338): the loop count of its live build in
 * config/tours-builds.json (null: no build yet) and the spot's own avalanche region, whose level is today's below.
 */
export interface ToursCard {
  loops: number | null;
  avalanche: AvalancheRegion | null;
}

const NO_TOURS: ToursCard = { loops: null, avalanche: null };

/**
 * The avalanche level of the first day the page shows (today, or tomorrow in the evening when the scores start
 * there, #436), as the day's chips show it (`levelMark`), with its words, and the day's name when it isn't today:
 * grey and said so when its bulletin has ended or the run is out of date (`noteMark`), never as current. That day
 * without a score: not available.
 */
function levelLine(v: SpotView, today: string, stale: string | null): string {
  const day = v.days.find((d) => d.date >= today);
  const top = day?.scores[0];
  if (!day || !top) return '<span class="muted">avalanche level not available</span>';
  const said = chipsFor(top, v)[0]!.said;
  return `${levelMark(top, v)} <span${noteMark(top, v, stale) ? ' class="muted"' : ''}>${esc(day.date === today ? said : `${dayLabel(day.date)}: ${said}`)}</span>`;
}

/** The map's legend as swatches, in the map's own colours: descent by grade, ride-out, way up, park zone, steep slopes and the day's level. */
function toursLegend(level: string): string {
  const s = TOURS_MAP;
  const sw = (label: string, style: string, cls = '') => `<span class="sw${cls}" role="img" aria-label="${label}" style="${style}"></span>`;
  // the outline class (30°) as the map draws it: its edge in its colour, not filled (#346)
  const steep = s.steep.classes
    .map(([deg, c]) => (deg === s.steep.outline.deg ? `<span class="tsteep line" style="border-color:${c}">${deg}°</span>` : `<span class="tsteep" style="background:${c}">${deg}°</span>`))
    .join('');
  const names = s.steep.classes.map(([deg]) => `${deg}°${deg === s.steep.outline.deg ? ' (outlined)' : ''}`);
  const said = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join('');
  return `<div class="tlegend">${sw('descent, darker where steeper', `background:linear-gradient(90deg,${s.descent.ramp.map(([, c]) => c).join(',')})`)}${sw('ride out', `background:${s.rideOut.colour}`)}${sw('way up', `border-top-color:${s.wayUp.colour}`, ' up')}${sw('park zone', `border-color:${s.zone.colour};color:${s.zone.colour}`, ' zone')}<span class="tsteeps" role="img" aria-label="slopes over ${said}">${steep}</span><span class="tlevel">${level}</span></div>`;
}

/**
 * The tours map's card (#338), after the scores: its loop count and a button; the map, its views (Simple or Topo,
 * and a 3D toggle), the layers button, the legend and the loop list appear on tap, by the module script, which reads the
 * layers embedded as JSON. Nothing loads before the tap. A spot without a live build says so, no button.
 */
function toursCard(v: SpotView, tours: ToursCard, today: string, stale: string | null): string {
  const kicker = (count: string) => `<h2 class="kicker"><span>Tours map</span>${count}</h2>`;
  if (tours.loops === null) return `<section class="card tours">${kicker('')}<p class="muted">No tours map for this spot yet.</p></section>`;
  // The base switch (Simple, Topo) and a 3D toggle over either: four views (`viewFor`, #380).
  const all = toursViews();
  const views = (['simple', 'topo'] as const).map((id, i) => `<button type="button" data-base="${id}" aria-pressed="${i === 0}">${all[id].label}</button>`).join('');
  const level = levelLine(v, today, stale);
  // `<` written as <: the data can't end its own tag.
  const config = JSON.stringify(toursMapConfig(v.spot.id, tours.avalanche)).replace(/</g, '\\u003c');
  return `<section class="card tours" data-tours-card>${kicker(`<span>${tours.loops === 1 ? '1 loop' : `${tours.loops} loops`}</span>`)}
<button type="button" data-tours-open>Show the tours map</button>
<div class="tbox" data-tours-box hidden><div class="tframe" data-tours-frame><div class="tbar"><span class="views" role="group" aria-label="View" data-tours-views>${views}</span><button type="button" class="t3d" data-tours-3d aria-pressed="false">${all['3d'].label}</button><button type="button" class="tlayers" data-tours-layers aria-expanded="false">Layers</button></div><div class="tsheet" data-tours-sheet hidden></div><div class="tmap" data-tours-map></div>${toursLegend(level)}</div><p class="muted tstatus" data-tours-status role="status" aria-live="polite"></p><div class="tdetails" data-tours-details hidden></div><div class="tlist" data-tours-list></div></div>
<template data-tours-level>${level}</template><template data-tours-icon="lift">${icon('lift', 18)}</template><template data-tours-icon="split">${icon('splitboard', 18)}</template>${(['download', 'watch', 'tick', 'flag'] as const).map((k) => `<template data-tours-icon="${k}">${icon(k)}</template>`).join('')}
<script type="application/json" id="pd-tours">${config}</script>
<script type="module" src="${TOURS_MAP_PATH}"></script>
</section>`;
}

/**
 * A spot's page: the pinned bar with the way back to More (`back`: to Your spots when it was opened from there, #276; #387), the spot's name with its star (filled when it's one of the user's
 * `favourites`, #268) and range, the out-of-date warning as on the mode screens, a card per day from today (Warsaw,
 * as the phone page), then its tours map's card (`tours`, #338) and its range's snow.
 */
export function renderSpotPage(v: SpotView, now: number, favourites: ReadonlySet<string> = new Set(), back: BackTo = 'more', tours: ToursCard = NO_TOURS): string {
  const today = localDate(now, ZONE);
  const stale = staleWords(v);
  const days = v.days.filter((d) => d.date >= today);
  const cards = days.length ? days.map((d) => dayCard(d, v, stale)).join('\n') : '<p class="card">Not scored in this run yet.</p>';
  const star = starButton(v.spot.id, favourites.has(v.spot.id), v.spot.name);
  return frame(
    `<header class="spothead"><div class="named"><h1>${esc(v.spot.name)}</h1>${star}</div><p class="muted">${esc(v.spot.range)}</p></header>${outOfDateWarn(v)}
${cards}
${toursCard(v, tours, today, stale)}
${rangeSnow(v, today)}`,
    true,
    back,
    v.spot.name,
  );
}

/** The page for a spot that isn't in the catalogue (404): the same look and the way back. */
export const renderSpotNotFound = () => frame('<p class="card">No such spot: pick one from the list on More.</p>');
