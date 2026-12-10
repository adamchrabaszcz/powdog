// The phone page's first screen (#150), a dashboard (#174): the answer first, then the details. The best
// pick on a mountain ridge, a tile per way of riding, the snow coming as layers, which day is good for
// what. Plain TypeScript, no I/O.

import { expiredWords } from '../core/avalanche.ts';
import { MODE_TITLE, dayLabel } from '../core/labels.ts';
import type { Best } from '../core/precedence.ts';
import { MODES, type Mode, type Score, isSafetyNote } from '../core/scoring/index.ts';
import { type DayPicks, type LatestView, OUT_OF_DATE_HOURS } from '../core/serve.ts';
import { homeButton } from './home-script.ts';
import { esc, logo } from './html.ts';
import { byRange, dayAxis, daysRead, rangeWords, strip } from './snow-screen.ts';
import { RIDGE, WORTH_GOING_FROM, bulletinLink, chipRow, chipsFor, confidenceDots, gauge, icon, reasonIconOf } from './visuals.ts';

export { WORTH_GOING_FROM };

/** A mode's name on a tile or a row: short, as on its tab. */
export const MODE_SHORT: Record<Mode, string> = { lift: 'Lift', splitboard: 'Splitboard', dog: 'Dog', piste: 'Piste' };

/** A day's lead pick: the spot to go to, or the top score when none is worth it. */
export const leadOf = (day: DayPicks): Score | undefined => day.picks.find((s) => s.spotId === day.best) ?? day.picks[0];

/**
 * The answer, on a mountain ridge (#174): the best pick's mode, spot, day and how sure, its gauge; then
 * why, short. Best's big header folds into the top bar from here (#162).
 */
function hero(best: Best | null, v: LatestView): string {
  const top = `<div class="hero-top">${logo(56)}<span class="name">powdog</span></div>`;
  if (!best) {
    const why = v.outOfDate ? `The last run is over ${OUT_OF_DATE_HOURS} h old: no pick is shown as the best.` : 'No spot scores for the next two days.';
    return `<article class="hero">${RIDGE}${top}<div class="answer"><div><h1>${v.outOfDate ? 'No current pick' : 'Nothing to pick'}</h1><p class="muted">${why}</p></div></div></article>`;
  }
  const s = best.score;
  return `<article class="hero card best">${RIDGE}${top}
<p class="kicker"><span class="modeline">${icon(best.mode, 18)}Best · ${esc(MODE_TITLE[best.mode])}</span></p>
<div class="answer"><div><h1>${esc(v.spotNames[s.spotId] ?? s.spotId)}</h1><p class="muted">${esc(dayLabel(best.date))} · ${confidenceDots(s.confidence)}</p></div>${gauge(s.score, 88)}</div>
</article>
${why(s, v)}`;
}

/** A reason with its icon; the kind is on the icon only, so it can't meet another rule (#174 review). */
const reasonItem = (s: Score, i: number) => `<li>${icon(reasonIconOf(s, i), 18)}<span>${esc(s.reasons[i]!)}</span></li>`;

/**
 * Why the best pick, short (design round 4): the day as a row of icons with numbers, the safety notes (the
 * avalanche line) always in words, the other reasons and why confidence isn't high a tap away.
 */
function why(s: Score, v: LatestView): string {
  // No best pick from an out-of-date run, so only an ended bulletin (#186) can make the level not current here.
  const expired = expiredWords(v.avalanche, s);
  const mark = expired ? ` <span class="muted">(${esc(expired)})</span>` : '';
  const safety = s.reasons.flatMap((_, i) =>
    isSafetyNote(s, i) ? [`<span class="li">${icon('avalanche', 18)}<span>${esc(s.reasons[i]!)}${mark}${bulletinLink(s, i)}</span></span>`] : [],
  );
  // Opened, the reasons in full below the icons, the text explaining them; the avalanche line, shown already, once (#175 feedback).
  const rest = s.reasons.flatMap((_, i) => (isSafetyNote(s, i) ? [] : [reasonItem(s, i)]));
  if (s.confidenceWhy) rest.push(`<li class="muted">${icon('dot', 18)}<span>${esc(s.confidenceWhy)}</span></li>`);
  const shown = `${chipRow(chipsFor(s, v))}<span class="reasons icons">${safety.join('')}</span>`;
  if (!rest.length) return `<p class="card why">${shown}</p>`;
  const more = `<span class="more muted">Reasons<span class="chev" aria-hidden="true">›</span></span>`;
  return `<details class="card why"><summary>${shown}${more}</summary><ul class="reasons icons">${rest.join('')}</ul></details>`;
}

/** Each mode's best day over the days the run has: its lead pick with the highest score. */
function modeBest(days: DayPicks[]): { day: DayPicks; lead: Score } | null {
  let out: { day: DayPicks; lead: Score } | null = null;
  for (const day of days) {
    const lead = leadOf(day);
    if (lead && (!out || lead.score > out.lead.score)) out = { day, lead };
  }
  return out;
}

/** A tile per way of riding (#174): its icon, its best day and spot, a small gauge; it leads to the mode's screen. */
function tiles(days: Partial<Record<Mode, DayPicks[]>>, best: Best | null, v: LatestView): string {
  const tile = (m: Mode) => {
    const top = modeBest(days[m] ?? []);
    const isBest = !!top && best?.mode === m && best.date === top.day.date && best.score.spotId === top.lead.spotId;
    const body = top
      ? `<span class="ts"><span><span class="spot">${esc(v.spotNames[top.lead.spotId] ?? top.lead.spotId)}</span><span class="day">${esc(dayLabel(top.day.date))}</span></span>${gauge(top.lead.score, 48, v.outOfDate)}</span>`
      : '<span class="ts"><span class="day">Nothing worth going for</span></span>';
    return `<a class="tile${isBest ? ' best' : ''}" href="#${m}"><span class="tm"><span>${MODE_SHORT[m]}</span>${icon(m)}</span>${body}</a>`;
  };
  return `<nav class="tiles" aria-label="Best per way of riding">${MODES.map(tile).join('')}</nav>`;
}

/** The snow coming, in short (#154, #174): the top three ranges as layered strips; it leads to the Snow screen. */
function snowTeaser(v: LatestView, today: string): string {
  const ranges = byRange(v).slice(0, 3);
  if (!ranges.length) return '';
  const read = daysRead(v, today);
  // Each range: its name and its strip, the figures on their bars (design round 4), the same as words for screen readers.
  const rows = ranges.map((r) => `<span class="trange"><b class="rname">${esc(r.range)}</b>${rangeWords(r, v, today, read)}${strip(r, today, read, v)}</span>`);
  // No aria-label: on a link it would replace the name, and screen readers would skip the lines (#164 review).
  return `<a class="card snow" href="#snow"><span class="snow-head">${icon('fresh', 18)}<h2>Snow coming</h2><span class="go" aria-hidden="true">›</span></span>${dayAxis(today)}${rows.join('')}</a>`;
}

/**
 * Which day is good for what (#174): a row per mode, a column per day the run has (up to a week), the
 * day's lead score in each square, green when worth going, the best pick outlined; each square leads to
 * its mode's screen.
 */
function weekGrid(days: Partial<Record<Mode, DayPicks[]>>, best: Best | null, outOfDate: boolean): string {
  const dates = [...new Set(MODES.flatMap((m) => (days[m] ?? []).map((d) => d.date)))].sort().slice(0, 7);
  if (!dates.length) return '';
  const head = dates.map((d) => {
    const [weekday, n] = dayLabel(d).split(' ');
    return `<span class="h">${weekday}<b>${n}</b></span>`;
  });
  const rows = MODES.map((m) => {
    const cells = dates.map((date) => {
      const day = (days[m] ?? []).find((d) => d.date === date);
      if (!day) return '<span class="cell none"></span>';
      const lead = leadOf(day);
      if (!lead) return `<a class="cell" href="#${m}">–</a>`;
      const isBest = best?.mode === m && best.date === date && best.score.spotId === lead.spotId;
      // An out-of-date run is never worth going (#175 review): no green.
      return `<a class="cell${!outOfDate && lead.score >= WORTH_GOING_FROM ? ' worth' : ''}${isBest ? ' best' : ''}" href="#${m}">${lead.score}</a>`;
    });
    return `<span class="m">${icon(m, 16)}${MODE_SHORT[m]}</span>${cells.join('')}`;
  });
  return `<section class="card week" aria-label="Which day is good for what"><h2>Which day is good for what</h2><div class="grid" style="--days:${dates.length}"><span></span>${head.join('')}${rows.join('')}</div></section>`;
}

export function bestScreen(v: LatestView, best: Best | null, days: Partial<Record<Mode, DayPicks[]>>, today: string): string {
  const notes = [
    v.outOfDate ? `<p class="warn">Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old. No pick is the best.</p>` : '',
    v.homeBase
      ? ''
      : `<div class="home"><p class="muted">No home base: the drive doesn’t count (split, dog and piste days).</p>${homeButton('Set home from my location')}</div>`,
  ].join('');
  // At a glance first, then the details (#174): the answer, each way of riding, the snow, the week.
  return `<section class="screen" id="best" aria-label="Best"><div class="content">
${hero(best, v)}
${notes}${tiles(days, best, v)}
${snowTeaser(v, today)}
${weekGrid(days, best, v.outOfDate)}
</div></section>`;
}
