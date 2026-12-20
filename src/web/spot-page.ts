// A spot's page (#230), picked from More's "Check a spot": that spot's score in every mode on each day from
// today, excluded ones too, then its range's snow as on Snow. A page of its own in the app's look, built by the
// Worker. Plain TypeScript, no I/O; the home script for its star (#268), the page reading fully without it.

import { dayLabel, localDate } from '../core/labels.ts';
import type { Score } from '../core/scoring/index.ts';
import type { SpotDayScores, SpotView } from '../core/spot-view.ts';
import { HOME_SCRIPT, PAGE_STATUS, starButton } from './home-script.ts';
import { ZONE, esc, head } from './html.ts';
import { noteMark, outOfDateWarn, reasonLines, scoreRow, staleWords } from './score-detail.ts';
import { SNOW_LEGEND, byRange, dayAxis, daysRead, rangeCard } from './snow-screen.ts';
import { CSS, SPOT_CSS } from './style.ts';
import { type Line, STRIPES, chipRow, chipsFor, groupedLines, liftBlock, problemRow } from './visuals.ts';

/** Where the back link goes (#276): Your spots when the page was opened from there, else the list on More. */
export type BackTo = 'fav' | 'more';

/** Back to the list the page was picked from. */
const BACK: Record<BackTo, string> = {
  more: '<a class="back" href="/app#more">‹ More</a>',
  fav: '<a class="back" href="/app#fav">‹ Your spots</a>',
};

/**
 * The page around a spot page's content: the app's head and look, one column; the home script and the page's status
 * line only where there's a star for them (#268), the page reading fully without them.
 */
const frame = (content: string, script = false, back: BackTo = 'more') => `<!doctype html>
<html lang="en">
${head(CSS + SPOT_CSS)}
<body>
${STRIPES}
<main class="spot">
${BACK[back]}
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
 * A spot's page: a back link to More (`back`: to Your spots when it was opened from there, #276), the spot's name with its star (filled when it's one of the user's
 * `favourites`, #268) and range, the out-of-date warning as on the mode screens, a card per day from today (Warsaw,
 * as the phone page), then its range's snow.
 */
export function renderSpotPage(v: SpotView, now: number, favourites: ReadonlySet<string> = new Set(), back: BackTo = 'more'): string {
  const today = localDate(now, ZONE);
  const stale = staleWords(v);
  const days = v.days.filter((d) => d.date >= today);
  const cards = days.length ? days.map((d) => dayCard(d, v, stale)).join('\n') : '<p class="card">Not scored in this run yet.</p>';
  const star = starButton(v.spot.id, favourites.has(v.spot.id), v.spot.name);
  return frame(
    `<header class="spothead"><div class="named"><h1>${esc(v.spot.name)}</h1>${star}</div><p class="muted">${esc(v.spot.range)}</p></header>${outOfDateWarn(v)}
${cards}
${rangeSnow(v, today)}`,
    true,
    back,
  );
}

/** The page for a spot that isn't in the catalogue (404): the same look and the way back. */
export const renderSpotNotFound = () => frame('<p class="card">No such spot: pick one from the list on More.</p>');
