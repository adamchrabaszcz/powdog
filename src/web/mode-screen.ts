// The phone page's mode screens (#155): a card per day, opening in place on the reasons, the day's other
// spots and the near misses, as the menu bar's submenus do. Plain TypeScript, no I/O.

import { MODE_TITLE, dayLabel, timeLabel } from '../core/labels.ts';
import type { Best } from '../core/precedence.ts';
import { type Mode, type Score, isSafetyNote } from '../core/scoring/index.ts';
import { type DayPicks, type LatestView, OUT_OF_DATE_HOURS } from '../core/serve.ts';
import { ZONE, esc } from './html.ts';
import { confidenceDots, gauge, icon, reasonIcon, scoreBar, worthLine } from './visuals.ts';

/** A reason, marked not current when the run is out of date and it's a safety note (`isSafetyNote`, ADR 0012). */
const reasonText = (s: Score, i: number, stale: string | null) =>
  stale && isSafetyNote(s, i) ? `${esc(s.reasons[i]!)} <span class="muted">(not current, ${esc(stale)})</span>` : esc(s.reasons[i]!);

/**
 * A score's reasons as scoring put them, the avalanche line first, marked as the menu bar marks them on an
 * out-of-date run; with `icons`, an icon each (#174). Then why confidence isn't high.
 */
function reasonList(s: Score, stale: string | null, from = 0, icons = false): string {
  const item = (kind: ReturnType<typeof reasonIcon>, text: string, cls = '') =>
    icons ? `<li class="${[kind, cls].filter(Boolean).join(' ')}">${icon(kind, 18)}<span>${text}</span></li>` : `<li${cls ? ` class="${cls}"` : ''}>${text}</li>`;
  const items = s.reasons.map((r, i) => item(reasonIcon(r), reasonText(s, i, stale))).slice(from);
  if (s.confidenceWhy) items.push(item('dot', `${s.confidence} confidence: ${esc(s.confidenceWhy)}`, 'muted'));
  return items.length ? `<ul class="reasons${icons ? ' icons' : ''}">${items.join('')}</ul>` : '';
}

/** One of the day's other spots: name and its score as a bar against the worth-going line (#174); it opens on its reasons. */
const otherSpot = (s: Score, v: LatestView, stale: string | null) =>
  `<details class="row scored"><summary><span class="sname">${esc(v.spotNames[s.spotId] ?? s.spotId)} <span class="muted">${s.score} · <span class="conf ${s.confidence}">${s.confidence}</span></span></span>${scoreBar(s.score, s.confidence)}</summary>${reasonList(s, stale)}</details>`;

/**
 * A near miss: a hollow bar to the score it would have had (#174) and the rules that put it out, the rest of
 * its reasons inside.
 */
function nearMiss(s: Score, v: LatestView, stale: string | null): string {
  const would = s.scoreIfAllowed === null ? '' : ` (${s.scoreIfAllowed})`;
  const why = s.reasons.slice(0, s.failedRules).map((_, i) => reasonText(s, i, stale)).join(' · ');
  return `<details class="row scored out"><summary><span class="sname">${esc(v.spotNames[s.spotId] ?? s.spotId)}${would}</span>${scoreBar(s.scoreIfAllowed, s.confidence, true)}<span class="muted why">out: ${why}</span></summary>${reasonList(s, stale, s.failedRules)}</details>`;
}

/**
 * A mode's day as a card (#155): the day's lead spot, score and how sure, "Best" when it's the best pick
 * of all; it opens in place on the reasons, the day's other spots and the near misses, as the menu bar's
 * submenus do. Only spans in the summary.
 */
function dayCard(day: DayPicks, mode: Mode, best: Best | null, v: LatestView, stale: string | null): string {
  const lead = day.picks.find((s) => s.spotId === day.best) ?? day.picks[0];
  const others = day.picks.filter((s) => s !== lead);
  const isBest = !!lead && best !== null && best.mode === mode && best.date === day.date && best.score.spotId === lead.spotId;
  const when = `${esc(dayLabel(day.date))}${isBest ? ' <b class="chip">Best</b>' : ''}`;
  // The day's spot big, with its gauge and how sure as dots and a word (#174).
  const head = lead
    ? `<span class="kicker"><span>${when}</span><span class="conf ${lead.confidence}">${confidenceDots(lead.confidence)} ${lead.confidence} confidence</span></span><span class="headline"><span><b class="spot">${esc(v.spotNames[lead.spotId] ?? lead.spotId)}</b><span class="muted worth">${worthLine(lead.score)}</span></span>${gauge(lead.score, 72)}</span>`
    : `<span class="kicker"><span>${when}</span></span><span class="nothing muted">Nothing worth going for</span>`;
  const body = [
    lead ? reasonList(lead, stale, 0, true) : '',
    others.length ? `<div class="sub"><h3>Other spots</h3>${others.map((s) => otherSpot(s, v, stale)).join('')}</div>` : '',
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
