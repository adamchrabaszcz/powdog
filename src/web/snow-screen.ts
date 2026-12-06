// The phone page's Snow screen (#154): one card per range with the snow coming, over a shared day axis.
// Plain TypeScript, no I/O.

import { dayLabel, daysLabel, localDate, timeLabel } from '../core/labels.ts';
import { MODEL_LABELS, type Model } from '../core/open-meteo.ts';
import type { SnowWindow } from '../core/plan-ahead.ts';
import { DEFAULT_SCORING } from '../core/scoring/index.ts';
import { type LatestView, OUT_OF_DATE_HOURS } from '../core/serve.ts';
import { type Snowfall, snowfallAmount } from '../core/snow-alerts.ts';
import { ZONE, esc, where } from './html.ts';
import { captionedStack, icon, layerBlocks, likelyCm } from './visuals.ts';

/** The days the Snow screen's strips cover, today first: as far as the ensemble reads (#154). */
export const STRIP_DAYS = DEFAULT_SCORING.planAhead.days;
/** The local date `n` days after `date` (YYYY-MM-DD). */
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const NARROW_DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow', timeZone: 'UTC' });
const between = (date: string, x: { from: string; until: string }) => date >= x.from && date <= x.until;
const days = (x: { from: string; until: string }) => (x.from === x.until ? dayLabel(x.from) : daysLabel(x.from, x.until));

/** One range on the Snow screen: its snowfall in the forecast, its likeliest plan-ahead window, or both. */
export interface RangeSnow {
  range: string;
  fall?: Snowfall;
  window?: SnowWindow;
}

/** One card per range: the forecast's snowfalls first (the most snow first), then the windows by chance. */
export function byRange(v: LatestView): RangeSnow[] {
  const out = new Map<string, RangeSnow>();
  for (const fall of v.snow ?? []) out.set(fall.range, { range: fall.range, fall });
  for (const window of v.planAhead?.windows ?? []) out.set(window.range, { ...(out.get(window.range) ?? { range: window.range }), window });
  return [...out.values()];
}

/** The days something was read for, first and last (local dates). */
export interface Read {
  first: string;
  last: string;
}

/**
 * The days anything was read for: the forecast's days 1–3, unless the run is out of date and carries
 * none, then plan ahead's, up to the ensemble's last day. A strip's other days are drawn hollow, never
 * as "no snow" (#164 review).
 */
export function daysRead(v: LatestView, today: string): Read {
  const { days, fromDay } = DEFAULT_SCORING.planAhead;
  return {
    first: v.outOfDate ? addDays(today, fromDay - 1) : today,
    last: v.planAhead ? addDays(localDate(Date.parse(v.planAhead.at), ZONE), days - 1) : addDays(today, fromDay - 2),
  };
}

/**
 * A range's days as a strip, one cell per day under the screen's day axis: on the forecast's snowfall and
 * the plan-ahead window a stack of layers by the amount (#174), solid for the forecast, pale by chance for
 * plan ahead; hollow outside what was `read`. Hidden from screen readers: the card's text says the same.
 * Spans, as everything inside a `<summary>` must be.
 */
export function strip(r: RangeSnow, today: string, read: Read): string {
  const cells = Array.from({ length: STRIP_DAYS }, (_, i) => {
    const date = addDays(today, i);
    if (r.fall && between(date, r.fall)) return `<i class="fall">${layerBlocks(likelyCm(r.fall))}</i>`;
    if (r.window && between(date, r.window)) return `<i class="chance" style="--p:${r.window.chancePct}%">${layerBlocks(likelyCm(r.window))}</i>`;
    return between(date, { from: read.first, until: read.last }) ? '<i></i>' : '<i class="unread"></i>';
  });
  return `<span class="strip" aria-hidden="true">${cells.join('')}</span>`;
}

/** The day axis the strips share: each day's initial and date. */
export function dayAxis(today: string): string {
  const cells = Array.from({ length: STRIP_DAYS }, (_, i) => {
    const date = addDays(today, i);
    return `<i>${NARROW_DAY.format(new Date(`${date}T12:00:00Z`))}<b>${Number(date.slice(8))}</b></i>`;
  });
  return `<div class="strip axis" aria-hidden="true">${cells.join('')}</div>`;
}

/** A day's place on the strip, 0 for today, kept to the strip's days. */
const dayIndex = (today: string, date: string) => Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);

/**
 * The figures on the strip, right above their days (#174 review): the forecast's amount over its days,
 * plan ahead's chance over its own, so a range with both reads as two marks, not two sentences. Hidden
 * from screen readers, which get `rangeWords`.
 */
export function stripLabels(r: RangeSnow, today: string): string {
  const label = (x: { from: string; until: string }, text: string, cls: string) => {
    const from = Math.max(dayIndex(today, x.from), 0);
    const to = Math.min(dayIndex(today, x.until), STRIP_DAYS - 1);
    return to < from ? '' : `<b class="${cls}" style="grid-column:${from + 1} / ${to + 2}">${text}</b>`;
  };
  const marks = [r.fall ? label(r.fall, esc(snowfallAmount(r.fall)), 'fall') : '', r.window ? label(r.window, `${r.window.chancePct}%`, 'chance') : ''];
  return `<span class="strip labels" aria-hidden="true">${marks.join('')}</span>`;
}

/** What the strip and its marks show, as words for screen readers. */
export function rangeWords(r: RangeSnow): string {
  const bar = DEFAULT_SCORING.planAhead.minCm48h;
  const said = [
    r.fall ? `${snowfallAmount(r.fall)}, ${days(r.fall)}` : '',
    r.window ? `${r.window.chancePct}% chance of ${bar}+ cm, ${r.window.lo}–${r.window.hi} cm, ${days(r.window)}` : '',
  ];
  return `<span class="sr">${esc(said.filter(Boolean).join('; '))}</span>`;
}

/**
 * A range's card: its name, the figures on the strip above their days; tapped, it opens in place on
 * stacks (a stack per model, or the runs' low, likely and high) and where, with a pin (#174 review: no
 * sentences the card already shows).
 */
function rangeCard(r: RangeSnow, v: LatestView, today: string, read: Read): string {
  const at = (spotId: string) => `<p class="at muted">${icon('pin', 16)}${esc(v.spotNames[spotId] ?? spotId)}</p>`;
  const detail: string[] = [];
  if (r.fall) {
    const models = Object.entries(r.fall.byModel).map(([m, cm]) => captionedStack(esc(MODEL_LABELS[m as Model] ?? m), Math.round(cm!)));
    if (models.length) detail.push(`<div class="stacks">${models.join('')}</div>`);
    detail.push(at(r.fall.spotId));
  }
  if (r.window) {
    const w = r.window;
    detail.push(`<div class="stacks">${[captionedStack('low', w.lo, true), captionedStack('likely', likelyCm(w), true), captionedStack('high', w.hi, true)].join('')}</div>`, at(w.spotId));
  }
  // Only phrasing content in the summary (#164 review): the marks and the strip are spans shown as blocks.
  return `<details class="card range"><summary><span class="head"><b>${esc(r.range)}</b><span class="chev" aria-hidden="true">›</span></span>${rangeWords(r)}${stripLabels(r, today)}${strip(r, today, read)}</summary><div class="detail">${detail.join('')}</div></details>`;
}

/**
 * The Snow screen (#154): one card per range with the snow coming, over a shared day axis, today first;
 * days 1–3 from the forecast, then plan ahead's chances from ECMWF's ensemble.
 */
export function snowScreen(v: LatestView, today: string): string {
  const bar = DEFAULT_SCORING.planAhead.minCm48h;
  const ranges = byRange(v);
  const read = daysRead(v, today);
  // An out-of-date run carries no snowfalls (serve.ts): say so, never "no big snowfall" (#164 review).
  const forecast = v.outOfDate ? 'the forecast’s snowfalls aren’t shown' : 'no big snowfall in the forecast';
  const warn = v.outOfDate ? `<p class="warn">Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old, so the forecast’s snowfalls aren’t shown.</p>\n` : '';
  const none = `${forecast[0]!.toUpperCase()}${forecast.slice(1)}${v.planAhead ? `, and no ${bar}+ cm likely in ECMWF’s ensemble outlook` : ''}.`;
  const cards = ranges.length ? ranges.map((r) => rangeCard(r, v, today, read)).join('\n') : `<p class="card">${none}</p>`;
  // Only what the cards don't show (#174 review): where plan ahead comes from and how old it is.
  const shaded = v.planAhead
    ? `Plan ahead: ECMWF’s ensemble, read ${esc(timeLabel(Date.parse(v.planAhead.at), ZONE))}.`
    : 'Plan ahead isn’t available now: ECMWF’s ensemble is read once a day.';
  return `<section class="screen" id="snow" aria-label="Snow"><div class="content">
${where('Snow')}${warn}${dayAxis(today)}
${cards}
<p class="note muted">${shaded}</p>
</div></section>`;
}
