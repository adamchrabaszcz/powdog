// The phone page's mode screens (#155): a card per day, opening in place on the reasons, the day's other
// spots, the nearby ones (#248) and the near misses, as the menu bar's submenus do. Plain TypeScript, no I/O.

import { expiredWords } from '../core/avalanche.ts';
import { MODE_TITLE, dayLabel, timeLabel } from '../core/labels.ts';
import type { Best } from '../core/precedence.ts';
import { type Mode, type Score, TOP_DEPTH_WORDS, isLevelReason } from '../core/scoring/index.ts';
import { type DayPicks, type LatestView, OUT_OF_DATE_HOURS } from '../core/serve.ts';
import { measuredWords } from '../core/stations.ts';
import { ZONE, esc } from './html.ts';
import {
  type Icon,
  bottomLine,
  bulletinNote,
  chipRow,
  chipsFor,
  confidenceDots,
  gauge,
  hasTopLine,
  icon,
  liftBlock,
  problemRow,
  readingNotes,
  reasonIconOf,
  reasonOrder,
} from './visuals.ts';

/**
 * The mark of a reason from the bulletin's level (`isLevelReason`, ADR 0012): its bulletin has ended (#186), else the run is out of date;
 * null when it's current.
 */
const noteMark = (s: Score, v: LatestView, stale: string | null) => expiredWords(v.avalanche, s) ?? (stale && `not current, ${stale}`);

/**
 * A reason; one from the bulletin's level (the safety note, or a rule it failed) marked with why it isn't current (`noteMark`);
 * the avalanche line then says a band rated on part of the spot's heights, or without a level links the bulletins (`bulletinNote`, #222, #231).
 */
const reasonText = (s: Score, i: number, mark: string | null, v: LatestView) =>
  `${mark && isLevelReason(s, i) ? `${esc(s.reasons[i]!)} <span class="muted">(${esc(mark)})</span>` : esc(s.reasons[i]!)}${bulletinNote(s, i, v)}`;

/**
 * A score's reasons, the avalanche line first, marked as the menu bar marks them on an out-of-date run, an
 * icon each (#174); then the snow at the top and right after it the bottom's (#241, `reasonOrder`,
 * `bottomLine`), then the rest. Then why confidence isn't high; then the stations' readings that don't anchor,
 * with their source and date, muted (#234, `readingNotes`); then what's open at the resort (#252, `liftBlock`).
 */
function reasonList(s: Score, v: LatestView, mark: string | null, from = 0): string {
  const item = (kind: Icon, text: string, cls = '') =>
    // The kind is on the icon only: as a class on the line it could meet another rule (a "snow" reason drew as the Snow card, #174 review).
    `<li${cls ? ` class="${cls}"` : ''}>${icon(kind, 18)}<span>${text}</span></li>`;
  const bottom = bottomLine(s, v);
  const top = hasTopLine(s);
  const items = reasonOrder(s).flatMap((i) => {
    if (i < from) return [];
    const line = item(reasonIconOf(s, i), reasonText(s, i, mark, v));
    return bottom && TOP_DEPTH_WORDS.test(s.reasons[i]!) ? [line, item('base', esc(bottom))] : [line];
  });
  // No top line (piste, a run from before #241): the bottom's after the reasons (#242 review).
  if (bottom && !top) items.push(item('base', esc(bottom)));
  if (s.confidenceWhy) items.push(item('dot', `${s.confidence} confidence: ${esc(s.confidenceWhy)}`, 'muted'));
  for (const n of readingNotes(s, v, { top, bottom: bottom !== null })) items.push(item('stake', esc(measuredWords(n)), n.anchored ? '' : 'muted'));
  // What's open that day at the spot's resort, in every mode (#252).
  return `${items.length ? `<ul class="reasons icons">${items.join('')}</ul>` : ''}${liftBlock(s, v)}`;
}

/**
 * An other spot or a near miss, opened (#225): what the lead shows, its day as icons, the bulletin's problems
 * and its reasons with an icon each, from `from`. The row's summary stays one line.
 */
const opened = (s: Score, v: LatestView, mark: string | null, from = 0) => `${chipRow(chipsFor(s, v))}${problemRow(s, v)}${reasonList(s, v, mark, from)}`;

/** One of the day's other spots, or a nearby one (#248): its name, how sure, and the same gauge as every score (#175 feedback); it opens as the lead does. */
const otherSpot = (s: Score, v: LatestView, stale: string | null) =>
  `<details class="row scored"><summary><span class="sname">${esc(v.spotNames[s.spotId] ?? s.spotId)} ${confidenceDots(s.confidence)}</span>${gauge(s.score, 40, stale !== null)}</summary>${opened(s, v, noteMark(s, v, stale))}</details>`;

/**
 * A near miss: a pale gauge to the score it would have had (#175 feedback; none when a fact put it out) and
 * the rules that did; opened, as the lead (#225), the rest of its reasons.
 */
function nearMiss(s: Score, v: LatestView, stale: string | null): string {
  const mark = noteMark(s, v, stale);
  const why = s.reasons.slice(0, s.failedRules).map((_, i) => reasonText(s, i, mark, v)).join(' · ');
  const g = s.scoreIfAllowed === null ? '' : gauge(s.scoreIfAllowed, 40, stale !== null, true);
  return `<details class="row scored out"><summary><span class="sname">${esc(v.spotNames[s.spotId] ?? s.spotId)}<span class="muted outwhy">out: ${why}</span></span>${g}</summary>${opened(s, v, mark, s.failedRules)}</details>`;
}

/**
 * A mode's day as a card (#155): the day's lead spot, score and how sure, "Best" when it's the best pick
 * of all; it opens in place on the reasons, the day's other spots, the nearby ones (#248) and the near
 * misses, as the menu bar's submenus do. Only spans in the summary.
 */
function dayCard(day: DayPicks, mode: Mode, best: Best | null, v: LatestView, stale: string | null): string {
  const lead = day.picks.find((s) => s.spotId === day.best) ?? day.picks[0];
  const others = day.picks.filter((s) => s !== lead);
  const isBest = !!lead && best !== null && best.mode === mode && best.date === day.date && best.score.spotId === lead.spotId;
  const when = `${esc(dayLabel(day.date))}${isBest ? ' <b class="chip">Best</b>' : ''}`;
  // The day's spot big, with its gauge, how sure as dots, and its day as a row of icons (#174, design round 4).
  const head = lead
    ? `<span class="kicker"><span>${when}</span>${confidenceDots(lead.confidence)}</span><span class="headline"><span><b class="spot">${esc(v.spotNames[lead.spotId] ?? lead.spotId)}</b></span>${gauge(lead.score, 72, v.outOfDate)}</span>${chipRow(chipsFor(lead, v))}`
    : `<span class="kicker"><span>${when}</span></span><span class="nothing muted">Nothing worth going for</span>`;
  const body = [
    // Opened (#175 feedback): the icons stay as they were, and the reasons below them in full, once, the
    // avalanche line first: the text is the explanation.
    // The bulletin's problems first (#186): what the avalanche level is about, as pictures.
    lead ? problemRow(lead, v) : '',
    lead ? reasonList(lead, v, noteMark(lead, v, stale)) : '',
    others.length ? `<div class="sub"><h3>Other spots</h3>${others.map((s) => otherSpot(s, v, stale)).join('')}</div>` : '',
    // The day trips when the top picks are far (#248): rows as the other spots, opening the same.
    day.nearby?.length ? `<div class="sub"><h3>Nearby</h3>${day.nearby.map((s) => otherSpot(s, v, stale)).join('')}</div>` : '',
    day.nearMisses.length ? `<div class="sub"><h3>Near misses</h3>${day.nearMisses.map((s) => nearMiss(s, v, stale)).join('')}</div>` : '',
  ].join('');
  if (!body) return `<div class="card day">${head}</div>`;
  return `<details class="card day"><summary>${head}</summary>${body}</details>`;
}

/** A mode's screen (#155): its full title, then a card per day from today. */
export function modeScreen(mode: Mode, days: DayPicks[], best: Best | null, v: LatestView): string {
  const stale = v.outOfDate ? `run of ${timeLabel(Date.parse(v.runAt), ZONE)}` : null;
  const warn = v.outOfDate ? `<p class="warn">Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old. No pick is the best, and the safety notes aren’t current.</p>` : '';
  const cards = days.length ? days.map((d) => dayCard(d, mode, best, v, stale)).join('\n') : '<p class="card muted">Nothing worth going for.</p>';
  return `<section class="screen" id="${mode}" aria-label="${MODE_TITLE[mode]}"><div class="content">
<h2 class="title">${icon(mode, 22)}${MODE_TITLE[mode]}</h2>${warn}
${cards}
</div></section>`;
}
