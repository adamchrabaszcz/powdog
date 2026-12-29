// The phone page's mode screens (#155): a card per day, opening in place on the reasons, the day's other
// spots, the nearby ones (#248) and the near misses, as the menu bar's submenus do. Plain TypeScript, no I/O.

import { MODE_NAME, MODE_SPOKEN, dayLabel } from '../core/labels.ts';
import type { Best } from '../core/precedence.ts';
import type { Mode, Score } from '../core/scoring/index.ts';
import type { DayPicks, LatestView } from '../core/serve.ts';
import { starButton } from './home-script.ts';
import { esc, spotHref } from './html.ts';
import { noteMark, opened, outOfDateWarn, outWhy, reasonList, staleWords } from './score-detail.ts';
import { chipRow, chipsFor, confidenceDots, gauge, icon, problemRow } from './visuals.ts';

/** The card a spot is named on (#375): the mode's screen and the day, which its link carries to the spot's page. */
interface OnCard {
  mode: Mode;
  date: string;
}

/**
 * A spot's name, a link to its page at the day (#375, back to this screen), with its star (#268), filled when it's one
 * of the user's `favourites`. Tapping the star never opens its row; nor does the link, which is interactive content in
 * the summary, so the browser follows it and leaves the card as it is.
 */
function named(spotId: string, v: LatestView, favourites: ReadonlySet<string>, on: OnCard, cls = ''): string {
  const name = v.spotNames[spotId] ?? spotId;
  const text = cls ? `<b class="${cls}">${esc(name)}</b>` : esc(name);
  return `<span class="named"><a href="${spotHref(spotId, on.mode, on.date)}">${text}</a>${starButton(spotId, favourites.has(spotId), name)}</span>`;
}

/** One of the day's other spots, or a nearby one (#248): its name and star, how sure, and the same gauge as every score (#175 feedback); it opens as the lead does. */
const otherSpot = (s: Score, v: LatestView, stale: string | null, favourites: ReadonlySet<string>, on: OnCard) =>
  `<details class="row scored"><summary><span class="sname">${named(s.spotId, v, favourites, on)} ${confidenceDots(s.confidence)}</span>${gauge(s.score, 40, stale !== null)}</summary>${opened(s, v, noteMark(s, v, stale))}</details>`;

/**
 * A near miss: a pale gauge to the score it would have had (#175 feedback; none when a fact put it out) and
 * the rules that did; opened, as the lead (#225), the rest of its reasons.
 */
function nearMiss(s: Score, v: LatestView, stale: string | null, favourites: ReadonlySet<string>, on: OnCard): string {
  const mark = noteMark(s, v, stale);
  const g = s.scoreIfAllowed === null ? '' : gauge(s.scoreIfAllowed, 40, stale !== null, true);
  return `<details class="row scored out"><summary><span class="sname">${named(s.spotId, v, favourites, on)}${outWhy(s, v, mark)}</span>${g}</summary>${opened(s, v, mark, s.failedRules)}</details>`;
}

/**
 * A mode's day as a card (#155): the day's lead spot, score and how sure, "Best" when it's the best pick
 * of all; it opens in place on the reasons, the day's other spots, the nearby ones (#248) and the near
 * misses, as the menu bar's submenus do. Only spans in the summary.
 */
function dayCard(day: DayPicks, mode: Mode, best: Best | null, v: LatestView, stale: string | null, favourites: ReadonlySet<string>): string {
  const lead = day.picks.find((s) => s.spotId === day.best) ?? day.picks[0];
  const others = day.picks.filter((s) => s !== lead);
  const on: OnCard = { mode, date: day.date };
  const isBest = !!lead && best !== null && best.mode === mode && best.date === day.date && best.score.spotId === lead.spotId;
  const when = `${esc(dayLabel(day.date))}${isBest ? ' <b class="chip">Best</b>' : ''}`;
  // The day's spot big, with its gauge, how sure as dots, and its day as a row of icons (#174, design round 4).
  const head = lead
    ? `<span class="kicker"><span>${when}</span>${confidenceDots(lead.confidence)}</span><span class="headline"><span>${named(lead.spotId, v, favourites, on, 'spot')}</span>${gauge(lead.score, 72, v.outOfDate)}</span>${chipRow(chipsFor(lead, v))}`
    : `<span class="kicker"><span>${when}</span></span><span class="nothing muted">Nothing worth going for</span>`;
  const body = [
    // Opened (#175 feedback): the icons stay as they were, and the reasons below them in full, once, the
    // avalanche line first: the text is the explanation.
    // The bulletin's problems first (#186): what the avalanche level is about, as pictures.
    lead ? problemRow(lead, v) : '',
    lead ? reasonList(lead, v, noteMark(lead, v, stale)) : '',
    others.length ? `<div class="sub"><h3>Other spots</h3>${others.map((s) => otherSpot(s, v, stale, favourites, on)).join('')}</div>` : '',
    // The day trips when the top picks are far (#248): rows as the other spots, opening the same.
    day.nearby?.length ? `<div class="sub"><h3>Nearby</h3>${day.nearby.map((s) => otherSpot(s, v, stale, favourites, on)).join('')}</div>` : '',
    day.nearMisses.length ? `<div class="sub"><h3>Near misses</h3>${day.nearMisses.map((s) => nearMiss(s, v, stale, favourites, on)).join('')}</div>` : '',
  ].join('');
  if (!body) return `<div class="card day">${head}</div>`;
  return `<details class="card day"><summary>${head}</summary>${body}</details>`;
}

/**
 * A mode's screen (#155): its name (#268, the meaning for screen readers), then a card per day from today; each
 * spot's star filled when it's one of the user's `favourites`.
 */
export function modeScreen(mode: Mode, days: DayPicks[], best: Best | null, v: LatestView, favourites: ReadonlySet<string> = new Set()): string {
  const stale = staleWords(v);
  const warn = outOfDateWarn(v);
  const cards = days.length ? days.map((d) => dayCard(d, mode, best, v, stale, favourites)).join('\n') : '<p class="card muted">Nothing worth going for.</p>';
  return `<section class="screen" id="${mode}" aria-label="${MODE_SPOKEN[mode]}"><div class="content">
<h2 class="title">${icon(mode, 22)}${MODE_NAME[mode]}</h2>${warn}
${cards}
</div></section>`;
}
