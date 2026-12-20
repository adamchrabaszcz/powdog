// The phone page's Snow screen (#154): one card per range with the snow coming, over a shared day axis.
// Plain TypeScript, no I/O.

import { dayLabel, daysLabel, localDate, timeLabel } from '../core/labels.ts';
import { MODEL_LABELS, type Model } from '../core/open-meteo.ts';
import { DEFAULT_SCORING } from '../core/scoring/index.ts';
import { type LatestView, OUT_OF_DATE_HOURS } from '../core/serve.ts';
import { snowfallAmount, snowfallDays } from '../core/snow-alerts.ts';
import { type RangeSnow, type Storm, daySpots, snowRanges, stormDays } from '../core/storms.ts';
import { ZONE, esc, where } from './html.ts';
import { SNOW_SCALE_CM, barFill, captionedBars, icon, stackedBars } from './visuals.ts';

/** The days the Snow screen's strips cover, today first: as far as the ensemble reads (#154). */
export const STRIP_DAYS = DEFAULT_SCORING.planAhead.days;
/** The local date `n` days after `date` (YYYY-MM-DD). */
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const NARROW_DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow', timeZone: 'UTC' });
const between = (date: string, x: { from: string; until: string }) => date >= x.from && date <= x.until;
const days = (x: { from: string; until: string }) => (x.from === x.until ? dayLabel(x.from) : daysLabel(x.from, x.until));

/**
 * One card per range, what comes soonest and most first (#183): the forecast's snow in days 1–3 (#178's
 * per-day figures), then plan ahead's chance; so Best's teaser, the first three, never misses the snow
 * of the next days. A run without per-day snow keeps the order it had: the forecast's snowfalls (the most
 * snow first), then the windows by chance.
 */
export function byRange(v: Pick<LatestView, 'snow' | 'planAhead' | 'forecastDays'>): RangeSnow[] {
  const ranges = snowRanges(v.snow, v.planAhead?.windows);
  if (!v.forecastDays || Object.keys(v.forecastDays).length === 0) return ranges;
  const soon = (r: RangeSnow) => {
    const spot = r.fall?.spotId ?? r.window?.spotId;
    return Object.values((spot && v.forecastDays?.[spot]) || {}).reduce((cm, d) => cm + d.cm, 0);
  };
  // A stable sort: ties keep the order above.
  return ranges.sort((a, b) => soon(b) - soon(a) || (b.window?.chancePct ?? 0) - (a.window?.chancePct ?? 0));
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
export function daysRead(v: Pick<LatestView, 'outOfDate' | 'planAhead'>, today: string): Read {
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

/** The strip's drawing: a day's width, the bars' height, room above them for the figures, below for the chance dots. */
const DAY_W = 20;
const BAR_H = 44;
const ROOM = 28;
const DOTS = 16;
/** A day's bar (#178): a 0–`DAY_SCALE_CM` cm scale per day, a day's snow being less than a snowfall's. */
export const DAY_SCALE_CM = 30;
/** A day's figure is written over its bar from this many cm, so a dusting doesn't crowd the strip. */
const FIGURE_FROM_CM = 5;

/**
 * A day as the strip draws it (#178): the forecast's cm, with the short-range runs' snowier cm and chance
 * when they were read (#102); or plan ahead's likely cm, snowier runs' cm and chance.
 */
type Day =
  | { kind: 'forecast'; cm: number; runs?: { hi: number; chancePct: number } }
  | { kind: 'plan'; cm: number; hi: number; chancePct: number }
  | { kind: 'read' }
  | { kind: 'unread' };

/** The strip's days, today first, from the view's per-day snow; a run before #178 has none, and `strip` falls back to its windows. */
export function stripDays(r: RangeSnow, v: Pick<LatestView, 'forecastDays' | 'planAhead' | 'shortRange'>, today: string, read: Read): Day[] | null {
  const spots = daySpots(r);
  const fc = spots.forecast ? v.forecastDays?.[spots.forecast] : undefined;
  const pa = spots.plan ? v.planAhead?.days?.[spots.plan] : undefined;
  if (!fc && !pa) return null;
  // A plan ahead carried from a run before #178 has no days: its window must still show (#179 review).
  if (r.window && !v.planAhead?.days) return null;
  // From plan ahead's first day on, a day without figures wasn't read (the ensemble's last, part day; a
  // gap; a spot the ensemble had no data for at all): hollow, never "no snow" (#179 review, #164 review).
  const planFrom = Object.values(v.planAhead?.days ?? {})
    .flatMap((byDate) => Object.keys(byDate))
    .sort()[0];
  return Array.from({ length: STRIP_DAYS }, (_, i): Day => {
    const date = addDays(today, i);
    const f = fc?.[date];
    // The same spot's short-range runs (#102): their cap and chance on the forecast's bar.
    const sr = spots.forecast ? v.shortRange?.days[spots.forecast]?.[date] : undefined;
    if (f) return { kind: 'forecast', cm: f.cm, ...(sr && { runs: { hi: sr.hi, chancePct: sr.chancePct } }) };
    const p = pa?.[date];
    if (p) return { kind: 'plan', cm: p.cm, hi: p.hi, chancePct: p.chancePct };
    if (planFrom !== undefined && date >= planFrom) return { kind: 'unread' };
    return between(date, { from: read.first, until: read.last }) ? { kind: 'read' } : { kind: 'unread' };
  });
}

/** A day's chance as a dot filled in quarters (design round 5, B): empty, a quarter, half, three quarters, full. */
function chanceDot(cx: number, cy: number, pct: number): string {
  const r = 4;
  const q = Math.round(pct / 25);
  const ring = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--snow)" stroke-width="1"/>`;
  if (q === 0) return ring;
  if (q === 4) return `${ring}<circle cx="${cx}" cy="${cy}" r="${r}" fill="var(--snow)"/>`;
  const a = (q / 4) * 2 * Math.PI;
  const ex = Math.round((cx + r * Math.sin(a)) * 10) / 10;
  const ey = Math.round((cy - r * Math.cos(a)) * 10) / 10;
  return `${ring}<path d="M${cx} ${cy}L${cx} ${cy - r}A${r} ${r} 0 ${q > 2 ? 1 : 0} 1 ${ex} ${ey}Z" fill="var(--snow)"/>`;
}

/**
 * A range's days as a strip under the screen's day axis. Per day (#178, design round 5, B): the forecast a
 * solid bar as tall as that day's cm; plan ahead a striped bar as tall as its likely cm, a light cap up to
 * what the snowier runs bring, and under it a dot that fills with the day's chance. Without per-day snow
 * (a run before #178), each snowfall one bar across its days (design round 4). A day without snow is a thin
 * line; a day nothing was read for, hollow, never "no snow" (#164 review). Under each storm (#196) a line
 * across its days and its total. Hidden from screen readers, which get `rangeWords`. An SVG, which a
 * `<summary>` may hold.
 */
export function strip(r: RangeSnow, today: string, read: Read, v: Pick<LatestView, 'forecastDays' | 'planAhead' | 'shortRange' | 'storms'> = {}): string {
  const w = STRIP_DAYS * DAY_W;
  const days = stripDays(r, v, today, read);
  if (!days) return windowStrip(r, today, read);
  const y = (cm: number) => Math.round(BAR_H - (Math.min(cm, DAY_SCALE_CM) / DAY_SCALE_CM) * (BAR_H - 4));
  const line = (x: number) => `<rect x="${x}" y="${BAR_H - 3}" width="${DAY_W - 4}" height="3" rx="1.5" fill="var(--track)"/>`;
  const drawn = days.map((d, i) => {
    const x = i * DAY_W + 2;
    const mid = x + (DAY_W - 4) / 2;
    if (d.kind === 'unread') return `<rect x="${x + 0.5}" y="${BAR_H - 3.5}" width="${DAY_W - 5}" height="3" rx="1.5" fill="none" stroke="var(--line)"/>`;
    if (d.kind === 'read') return line(x);
    const figure = d.cm >= FIGURE_FROM_CM ? `<text x="${mid}" y="${y(d.cm) - 4}" text-anchor="middle" class="fig">${d.cm}</text>` : '';
    const capOf = (hi: number) => (hi >= 1 ? `<rect x="${x}" y="${y(hi)}" width="${DAY_W - 4}" height="${BAR_H - y(hi)}" rx="3" class="cap"/>` : '');
    if (d.kind === 'forecast') {
      const bar = d.cm >= 1 ? `<rect x="${x}" y="${y(d.cm)}" width="${DAY_W - 4}" height="${BAR_H - y(d.cm)}" rx="3" fill="${barFill(false)}"/>` : d.runs && d.runs.hi >= 1 ? '' : line(x);
      // The runs' cap behind the forecast's bar and their chance under it (#102), as plan ahead's days.
      return d.runs ? `${capOf(d.runs.hi)}${bar}${figure}${chanceDot(mid, BAR_H + 10, d.runs.chancePct)}` : `${bar}${figure}`;
    }
    const cap = capOf(d.hi);
    const bar = d.cm >= 1 ? `<rect x="${x}" y="${y(d.cm)}" width="${DAY_W - 4}" height="${BAR_H - y(d.cm)}" rx="3" fill="${barFill(true)}"/>` : d.hi >= 1 ? '' : line(x);
    return `${cap}${bar}${figure}${chanceDot(mid, BAR_H + 10, d.chancePct)}`;
  });
  const storms = (v.storms?.[r.range] ?? []).map((st) => stormLine(st, today));
  return `<svg class="strip" viewBox="0 -${ROOM} ${w} ${BAR_H + ROOM + DOTS + (storms.length ? STORM_ROW : 0)}" aria-hidden="true">${drawn.join('')}${storms.join('')}</svg>`;
}

/** Room under the chance dots for the storms' lines and totals (#196). */
const STORM_ROW = 22;
/** A storm's line, under the dots. */
const STORM_Y = BAR_H + DOTS + 4;
/** A storm's line is drawn this thick. */
const STORM_STROKE = 3;

/**
 * A storm under the strip (#196): a line across its days, solid over the forecast's, dashed over plan
 * ahead's, and its total centred under it: "≈71 cm" for three days or more, "≈8" when shorter.
 */
function stormLine(st: Storm, today: string): string {
  const start = dayIndex(today, st.from) * DAY_W + 2;
  const end = (dayIndex(today, st.until) + 1) * DAY_W - 2;
  const cap = STORM_STROKE / 2;
  // The forecast's part ends at its last day's edge, where plan ahead's dashes start; alone, it ends with its cap.
  const join = st.forecastUntil ? (st.plan ? (dayIndex(today, st.forecastUntil) + 1) * DAY_W : end - cap) : start;
  const line = (x1: number, x2: number, how: string) =>
    `<line x1="${x1}" y1="${STORM_Y}" x2="${x2}" y2="${STORM_Y}" stroke="var(--snow)" stroke-width="${STORM_STROKE}" ${how}/>`;
  const solid = st.forecastUntil ? line(start + cap, join, 'stroke-linecap="round"') : '';
  const dashed = st.plan ? line(join, end, 'stroke-dasharray="4 3"') : '';
  const long = dayIndex(today, st.until) - dayIndex(today, st.from) >= 2;
  return `${solid}${dashed}<text x="${(start + end) / 2}" y="${STORM_Y + 14}" text-anchor="middle" class="fig">≈${st.totalCm}${long ? ' cm' : ''}</text>`;
}

/** The strip before #178: each snowfall one bar across its two-day window (design round 4, 3A). */
function windowStrip(r: RangeSnow, today: string, read: Read): string {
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

/**
 * What the strips' marks mean, at the bottom of the screen (#102): each mark drawn as the strips draw it,
 * with a word or two. The cards' words for screen readers say it all already, so this is for the eye only.
 */
export const SNOW_LEGEND = `<p class="snowkey muted" aria-hidden="true">${(
  [
    [`<rect y="2" width="12" height="14" rx="3" fill="${barFill(false)}"/>`, 'Forecast'],
    [`<rect y="2" width="12" height="14" rx="3" fill="${barFill(true)}"/>`, 'Plan ahead'],
    [`<rect y="0" width="12" height="16" rx="3" class="cap"/><rect y="8" width="12" height="8" rx="3" fill="${barFill(false)}"/>`, 'Snowier runs'],
    [chanceDot(6, 9, 50), `Chance of ${DEFAULT_SCORING.planAhead.dayMinCm}+ cm`],
    // A storm's line (#196): solid, then dashed, as under the strips.
    [
      `<line x1="1.5" y1="9" x2="11" y2="9" stroke="var(--snow)" stroke-width="${STORM_STROKE}" stroke-linecap="round"/><line x1="11" y1="9" x2="24" y2="9" stroke="var(--snow)" stroke-width="${STORM_STROKE}" stroke-dasharray="4 3"/>`,
      'A storm: opened, each total covers it',
      24,
    ],
  ] as [string, string, number?][]
)
  .map(([mark, words, w = 12]) => `<span><svg width="${w}" height="16" viewBox="0 0 ${w} 16">${mark}</svg>${words}</span>`)
  .join('')}</p>`;

/** The day axis the strips share: each day's initial and date. */
export function dayAxis(today: string): string {
  const cells = Array.from({ length: STRIP_DAYS }, (_, i) => {
    const date = addDays(today, i);
    return `<i>${NARROW_DAY.format(new Date(`${date}T12:00:00Z`))}<b>${Number(date.slice(8))}</b></i>`;
  });
  return `<div class="strip axis" aria-hidden="true">${cells.join('')}</div>`;
}

/**
 * The storms an opened card shows (#196): the range's own, and plan ahead's window as one more when no storm
 * covers any of its days (a split ensemble: a good chance of 20+ cm, every day's median low), so the window
 * is never left out, and a card never opens empty (#196 review); in date order. The strip draws no line for it.
 */
function cardStorms(r: RangeSnow, v: Pick<LatestView, 'storms'>): Storm[] {
  const own = v.storms?.[r.range] ?? [];
  const w = r.window;
  if (!w || own.some((st) => st.from <= w.until && st.until >= w.from)) return own;
  const plan = { from: w.from, until: w.until, lo: w.lo, likely: likelyCm(w), hi: w.hi, chancePct: w.chancePct, runs: w.runs };
  const window: Storm = { from: w.from, until: w.until, models: {}, forecastCm: 0, plan, totalCm: plan.likely, stillSnowing: false, spots: { plan: w.spotId } };
  return [...own, window].sort((a, b) => a.from.localeCompare(b.from));
}

/**
 * A storm in words (#196): "Wed 9–Tue 15: about 71 cm (models 70–80 with plan ahead's likely)", the models'
 * figures being the stacked bars'.
 */
function stormWords(st: Storm): string {
  const bars = Object.values(st.models).map((cm) => cm! + (st.plan?.likely ?? 0));
  const [lo, hi] = [Math.min(...bars), Math.max(...bars)];
  const forecast = !st.forecastUntil ? '' : bars.length > 1 ? `models ${lo === hi ? lo : `${lo}–${hi}`}` : 'forecast';
  const how = st.plan ? (forecast ? `${forecast} with plan ahead’s likely` : 'plan ahead’s likely') : forecast;
  return `${stormDays(st)}: about ${st.totalCm} cm (${how}${st.stillSnowing ? ', still snowing' : ''})`;
}

/**
 * What the strip shows, as words for screen readers: per day with per-day snow (#178), the days with snow
 * or a chance of it, then each storm (#196); otherwise the snowfall and the window.
 */
export function rangeWords(r: RangeSnow, v: Pick<LatestView, 'forecastDays' | 'planAhead' | 'shortRange' | 'storms'> = {}, today = '', read?: Read): string {
  const perDay = today && read ? stripDays(r, v, today, read) : null;
  if (perDay) {
    const said = perDay.flatMap((d, i) => {
      const when = dayLabel(addDays(today, i)).replace(/ \w+$/, '');
      const runs = d.kind === 'forecast' && d.runs && (d.cm >= 1 || d.runs.chancePct >= 25) ? `, up to ${d.runs.hi}, ${d.runs.chancePct}% chance of ${DEFAULT_SCORING.planAhead.dayMinCm}+` : '';
      if (d.kind === 'forecast' && (d.cm >= 1 || runs)) return [`${when}: ${d.cm} cm${runs}`];
      if (d.kind === 'plan' && (d.cm >= 1 || d.chancePct >= 25)) return [`${when}: likely ${d.cm} cm, up to ${d.hi}, ${d.chancePct}% chance of ${DEFAULT_SCORING.planAhead.dayMinCm}+`];
      return [];
    });
    said.push(...cardStorms(r, v).map(stormWords));
    return `<span class="sr">${esc(said.length ? said.join('; ') : 'no snow in sight')}</span>`;
  }
  const bar = DEFAULT_SCORING.planAhead.minCm48h;
  const said = [
    r.fall ? `${snowfallAmount(r.fall)}, ${days(r.fall)}` : '',
    r.window ? `${r.window.chancePct}% chance of ${bar}+ cm, ${r.window.lo}–${r.window.hi} cm, ${days(r.window)}` : '',
  ];
  return `<span class="sr">${esc(said.filter(Boolean).join('; '))}</span>`;
}

/** A storm's bars (#196): each model's with plan ahead's likely on top, or, only in plan ahead, the runs' low, likely and high. */
function stormBars(st: Storm): { label: string; cm: number; top: number }[] {
  if (st.forecastUntil) return Object.entries(st.models).map(([m, cm]) => ({ label: MODEL_LABELS[m as Model] ?? m, cm: cm!, top: st.plan?.likely ?? 0 }));
  const p = st.plan!;
  return p.lo !== undefined && p.hi !== undefined
    ? [{ label: 'low', cm: p.lo, top: 0 }, { label: 'likely', cm: p.likely, top: 0 }, { label: 'high', cm: p.hi, top: 0 }]
    : [{ label: 'likely', cm: p.likely, top: 0 }];
}

/**
 * A storm's group in an opened card (#196, design round A): headed by its days and "total" with its spot
 * pinned (both when it crosses from one to another), a line saying what the bars add up, then the bars on
 * the card's one scale.
 */
function stormGroup(st: Storm, v: Pick<LatestView, 'spotNames'>, scaleCm: number): string {
  const spots = [...new Set([st.spots.forecast, st.spots.plan].filter((x): x is string => x !== undefined))];
  const at = spots.map((id) => esc(v.spotNames[id] ?? id)).join(' · ');
  const p = st.plan;
  const sub = st.forecastUntil
    ? `Each model ${snowfallDays({ from: st.from, until: st.forecastUntil })}${p ? ` + likely ${snowfallDays(p)} on top` : ''}${st.stillSnowing ? ', still snowing' : ''}`
    : p!.chancePct !== undefined
      ? `Plan ahead · ${p!.chancePct}% of ${p!.runs} runs`
      : 'Plan ahead · likely, from the days’ medians';
  const bars = stormBars(st);
  const chart = !bars.length ? '' : st.forecastUntil && p ? stackedBars(bars, scaleCm) : captionedBars(bars, !st.forecastUntil, scaleCm);
  return `<p class="grouphead"><b>${esc(stormDays(st))} total</b><span class="at muted">${icon('pin', 14)}${at}</span></p><p class="groupsub muted">${esc(sub)}</p>${chart}`;
}

/** What a range's card reads from the view: the spots' names and the snow coming. */
export type SnowCardView = Pick<LatestView, 'spotNames' | 'forecastDays' | 'planAhead' | 'shortRange' | 'storms'>;

/**
 * A range's card: its name and its strip; tapped, it opens in place on a group per storm (#196), each
 * with its spot pinned, its bars on one scale for the card so the storms compare. A spot's page shows its
 * range's (#230).
 */
export function rangeCard(r: RangeSnow, v: SnowCardView, today: string, read: Read): string {
  const storms = cardStorms(r, v);
  const scaleCm = Math.max(SNOW_SCALE_CM, ...storms.flatMap((st) => stormBars(st).map((b) => b.cm + b.top)));
  const detail = storms.map((st) => stormGroup(st, v, scaleCm));
  // Only phrasing content in the summary (#164 review): the words for screen readers and the strip's SVG.
  return `<details class="card range"><summary><span class="head"><b>${esc(r.range)}</b><span class="chev" aria-hidden="true">›</span></span>${rangeWords(r, v, today, read)}${strip(r, today, read, v)}</summary><div class="detail">${detail.join('')}</div></details>`;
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
  // Only what the cards don't show (#174 review): where the runs come from and how old plan ahead is.
  const runs = Object.keys(v.shortRange?.days ?? {}).length ? 'Days 1–3: ICON’s ensembles, read every run. ' : '';
  const shaded = v.planAhead
    ? `${runs}Plan ahead: ECMWF’s ensemble, read ${esc(timeLabel(Date.parse(v.planAhead.at), ZONE))}.`
    : `${runs}Plan ahead isn’t available now: ECMWF’s ensemble is read once a day.`;
  return `<section class="screen" id="snow" aria-label="Snow"><div class="content">
${where('Snow')}${warn}<div class="snowhead">${dayAxis(today)}</div>
${cards}
${ranges.length ? SNOW_LEGEND : ''}
<p class="note muted">${shaded}</p>
</div></section>`;
}
