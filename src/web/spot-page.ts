// A spot's page (#230), picked from More's "Check a spot": that spot's score in every mode on each day from
// today, excluded ones too, then its range's snow as on Snow. A page of its own in the app's look, built by the
// Worker. Plain TypeScript, no I/O; no script.

import { MODE_TITLE, dayLabel, localDate } from '../core/labels.ts';
import type { Score } from '../core/scoring/index.ts';
import type { SpotDayScores, SpotView } from '../core/spot-view.ts';
import { ZONE, esc, head } from './html.ts';
import { noteMark, outOfDateWarn, outWhy, reasonList, staleWords } from './score-detail.ts';
import { SNOW_LEGEND, byRange, dayAxis, daysRead, rangeCard } from './snow-screen.ts';
import { CSS, SPOT_CSS } from './style.ts';
import { STRIPES, chipRow, chipsFor, confidenceDots, gauge, icon, problemRow } from './visuals.ts';

/** Back to the list the page was picked from. */
const BACK = '<a class="back" href="/app#more">‹ More</a>';

/** The page around a spot page's content: the app's head and look, one column, no script. */
const frame = (content: string) => `<!doctype html>
<html lang="en">
${head(CSS + SPOT_CSS)}
<body>
${STRIPES}
<main class="spot">
${BACK}
${content}
</main>
</body>
</html>
`;

/**
 * A mode's row on a day (#230): its icon and title, how sure, the gauge; opened, its reasons with an icon each,
 * marked as on the mode screens (`noteMark`). A mode the spot is out of: pale as a near miss, a pale gauge to the
 * score it could have had (none when a fact put it out), why it's out, and opened the rest of its reasons, its
 * safety notes always among them.
 */
function modeRow(s: Score, v: SpotView, stale: string | null): string {
  const mark = noteMark(s, v, stale);
  const mode = `<span class="modeline">${icon(s.mode, 18)}${MODE_TITLE[s.mode]}${s.excluded ? '' : ` ${confidenceDots(s.confidence)}`}</span>`;
  if (!s.excluded) return `<details class="row scored"><summary><span class="sname">${mode}</span>${gauge(s.score, 40, stale !== null)}</summary>${reasonList(s, v, mark)}</details>`;
  const g = s.scoreIfAllowed === null ? '' : gauge(s.scoreIfAllowed, 40, stale !== null, true);
  return `<details class="row scored out"><summary><span class="sname">${mode}${outWhy(s, v, mark)}</span>${g}</summary>${reasonList(s, v, mark, s.failedRules)}</details>`;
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
 * A day as a card: its day as icons and the bulletin's problems once, from its best mode's score (the first, as
 * `spotView` orders them), then a row per mode, best first.
 */
function dayCard(d: SpotDayScores, v: SpotView, stale: string | null): string {
  const top = d.scores[0]!;
  const rows = d.scores.map((s) => modeRow(s, v, stale)).join('');
  return `<section class="card day"><h2 class="kicker"><span>${esc(dayLabel(d.date))}${sideTag(top, v)}</span></h2>${chipRow(chipsFor(top, v))}${problemRow(top, v)}<div class="sub">${rows}</div></section>`;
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
 * A spot's page: a back link to More, the spot's name and range, the out-of-date warning as on the mode screens,
 * a card per day from today (Warsaw, as the phone page), then its range's snow.
 */
export function renderSpotPage(v: SpotView, now: number): string {
  const today = localDate(now, ZONE);
  const stale = staleWords(v);
  const days = v.days.filter((d) => d.date >= today);
  const cards = days.length ? days.map((d) => dayCard(d, v, stale)).join('\n') : '<p class="card">Not scored in this run yet.</p>';
  return frame(`<header class="spothead"><h1>${esc(v.spot.name)}</h1><p class="muted">${esc(v.spot.range)}</p></header>${outOfDateWarn(v)}
${cards}
${rangeSnow(v, today)}`);
}

/** The page for a spot that isn't in the catalogue (404): the same look and the way back. */
export const renderSpotNotFound = () => frame('<p class="card">No such spot: pick one from the list on More.</p>');
