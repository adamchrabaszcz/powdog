// The phone page's Snow screen (#154): one card per range with the snow coming, over a shared day axis.
// Plain TypeScript, no I/O.

import { dayLabel, daysLabel, localDate, timeLabel } from '../core/labels.ts';
import { MODEL_LABELS, type Model } from '../core/open-meteo.ts';
import type { SnowWindow } from '../core/plan-ahead.ts';
import { DEFAULT_SCORING } from '../core/scoring/index.ts';
import { type LatestView, OUT_OF_DATE_HOURS } from '../core/serve.ts';
import { type Snowfall, snowfallAmount } from '../core/snow-alerts.ts';
import { ZONE, esc, where } from './html.ts';
import { SNOW_SCALE_CM, barFill, captionedBars, icon } from './visuals.ts';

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

/** The amount a bar stands for: the middle of the low and high figures, or the one figure there is. */
export const likelyCm = (x: { lo: number | null; hi: number | null; cm?: number }) =>
  x.lo !== null && x.hi !== null ? Math.round((x.lo + x.hi) / 2) : Math.round(x.cm ?? 0);

/** A day's place on the strip, 0 for today. */
const dayIndex = (today: string, date: string) => Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);

/** The strip's drawing: a day's width, the bars' height, and room above them for the figures. */
const DAY_W = 20;
const BAR_H = 44;
const ROOM = 28;

/**
 * A range's days as a strip under the screen's day axis (design round 4, 3A): each snowfall one bar across
 * its days, as tall as its likely cm, the figure right on top; solid for the forecast, striped for plan
 * ahead with its chance in a pill. A day without snow is a thin line; a day nothing was read for, hollow,
 * never "no snow" (#164 review). Hidden from screen readers, which get `rangeWords`. An SVG, which a
 * `<summary>` may hold.
 */
export function strip(r: RangeSnow, today: string, read: Read): string {
  const w = STRIP_DAYS * DAY_W;
  const y = (cm: number) => Math.round(BAR_H - (Math.min(cm, SNOW_SCALE_CM) / SNOW_SCALE_CM) * (BAR_H - 4));
  const span = (x: { from: string; until: string }) => [Math.max(dayIndex(today, x.from), 0), Math.min(dayIndex(today, x.until), STRIP_DAYS - 1)] as const;
  const events = [
    ...(r.fall ? [{ at: span(r.fall), cm: likelyCm(r.fall), figure: snowfallAmount(r.fall).replace(' cm', ''), plan: false, pct: null as number | null }] : []),
    ...(r.window ? [{ at: span(r.window), cm: likelyCm(r.window), figure: `${r.window.lo}–${r.window.hi}`, plan: true, pct: r.window.chancePct }] : []),
  ].filter((e) => e.at[1] >= e.at[0]);
  const covered = (i: number) => events.some((e) => i >= e.at[0] && i <= e.at[1]);
  const base = Array.from({ length: STRIP_DAYS }, (_, i) => {
    if (covered(i)) return '';
    const x = i * DAY_W + 2;
    return between(addDays(today, i), { from: read.first, until: read.last })
      ? `<rect x="${x}" y="${BAR_H - 3}" width="${DAY_W - 4}" height="3" rx="1.5" fill="var(--track)"/>`
      : `<rect x="${x + 0.5}" y="${BAR_H - 3.5}" width="${DAY_W - 5}" height="3" rx="1.5" fill="none" stroke="var(--line)"/>`;
  });
  const bars = events.map((e) => {
    const x = e.at[0] * DAY_W + 2;
    const bw = (e.at[1] - e.at[0] + 1) * DAY_W - 4;
    const mid = x + bw / 2;
    const top = y(e.cm);
    const pill = e.pct === null ? '' : `<rect x="${mid - 17}" y="${top - 30}" width="34" height="15" rx="7.5" class="pill"/><text x="${mid}" y="${top - 19}" text-anchor="middle" class="pct">${e.pct}%</text>`;
    return `<rect x="${x}" y="${top}" width="${bw}" height="${BAR_H - top}" rx="4" fill="${barFill(e.plan)}"/><text x="${mid}" y="${top - 4}" text-anchor="middle" class="fig">${esc(e.figure)}</text>${pill}`;
  });
  return `<svg class="strip" viewBox="0 -${ROOM} ${w} ${BAR_H + ROOM}" aria-hidden="true">${base.join('')}${bars.join('')}</svg>`;
}

/** The key, once above the strips: solid is the forecast, striped plan ahead. */
export const SNOW_KEY = `<p class="key muted" aria-hidden="true"><span><svg width="18" height="12"><rect width="18" height="12" rx="3" fill="${barFill(false)}"/></svg>Forecast</span><span><svg width="18" height="12"><rect width="18" height="12" rx="3" fill="${barFill(true)}"/></svg>Plan ahead</span></p>`;

/** The day axis the strips share: each day's initial and date. */
export function dayAxis(today: string): string {
  const cells = Array.from({ length: STRIP_DAYS }, (_, i) => {
    const date = addDays(today, i);
    return `<i>${NARROW_DAY.format(new Date(`${date}T12:00:00Z`))}<b>${Number(date.slice(8))}</b></i>`;
  });
  return `<div class="strip axis" aria-hidden="true">${cells.join('')}</div>`;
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
 * A range's card: its name and its strip; tapped, it opens in place on two labelled groups (design round
 * 4): the forecast, a bar per model, and plan ahead, the runs' low, likely and high, striped; each with
 * its spot pinned, so it's clear which is which.
 */
function rangeCard(r: RangeSnow, v: LatestView, today: string, read: Read): string {
  const group = (title: string, spotId: string, chart: string) =>
    `<p class="grouphead"><b>${title}</b><span class="at muted">${icon('pin', 14)}${esc(v.spotNames[spotId] ?? spotId)}</span></p>${chart}`;
  const detail: string[] = [];
  if (r.fall) {
    const models = Object.entries(r.fall.byModel).map(([m, cm]) => ({ label: MODEL_LABELS[m as Model] ?? m, cm: Math.round(cm!) }));
    detail.push(group('Forecast · each model', r.fall.spotId, models.length ? captionedBars(models, false) : ''));
  }
  if (r.window) {
    const w = r.window;
    const runs = [{ label: 'low', cm: w.lo }, { label: 'likely', cm: likelyCm(w) }, { label: 'high', cm: w.hi }];
    detail.push(group(`Plan ahead · ${w.chancePct}% of ${w.runs} runs`, w.spotId, captionedBars(runs, true)));
  }
  // Only phrasing content in the summary (#164 review): the words for screen readers and the strip's SVG.
  return `<details class="card range"><summary><span class="head"><b>${esc(r.range)}</b><span class="chev" aria-hidden="true">›</span></span>${rangeWords(r)}${strip(r, today, read)}</summary><div class="detail">${detail.join('')}</div></details>`;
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
${where('Snow')}${warn}${SNOW_KEY}${dayAxis(today)}
${cards}
<p class="note muted">${shaded}</p>
</div></section>`;
}
