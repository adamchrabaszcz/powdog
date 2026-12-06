// The phone page (#150, ADR 0002): one user's view of the latest run as one HTML page, built by the Worker.
// Plain TypeScript, no I/O; no framework, no build step, no script in the page.
//
// Screens side by side, swiped left and right (CSS scroll snap), in a fixed order: the menu bar's, so a
// screen is always the same number of swipes away. One frame around them, as in an app (#162): the top
// bar with the tabs and the bottom bar with the dots stay, only the content slides and scrolls, and the
// markers follow the finger through scroll-driven animations, so still no script. Best, Snow, a screen per
// mode, More.

import { coverageLines } from '../core/coverage.ts';
import { MODE_TITLE, dayLabel, daysLabel, localDate, timeLabel } from '../core/labels.ts';
import { MODEL_LABELS, type Model } from '../core/open-meteo.ts';
import type { SnowWindow } from '../core/plan-ahead.ts';
import { type Best, bestPick } from '../core/precedence.ts';
import { DEFAULT_SCORING, MODES, type Mode, type Score, isSafetyNote } from '../core/scoring/index.ts';
import { type DayPicks, type LatestView, OUT_OF_DATE_HOURS } from '../core/serve.ts';
import { type Snowfall, snowfallAmount, snowfallDays } from '../core/snow-alerts.ts';

const ZONE = DEFAULT_SCORING.daytime.timeZone;
/** Worth going for: the same bar as a pick alert and the menu bar's filled circle. */
const WORTH_GOING_FROM = DEFAULT_SCORING.alerts.minScore;
/** Where "How it works" leads. */
const README = 'https://github.com/adamchrabaszcz/powdog#readme';

interface Screen {
  id: string;
  label: string;
}
/** A mode's tab (#155): short, so seven tabs fit a phone; its screen has the full title. */
const MODE_TAB: Record<Mode, string> = { lift: 'Lift', splitboard: 'Split', dog: 'Dog', piste: 'Piste' };
const SCREENS: Screen[] = [
  { id: 'best', label: 'Best' },
  { id: 'snow', label: 'Snow' },
  ...MODES.map((m) => ({ id: m, label: MODE_TAB[m] })),
  { id: 'more', label: 'More' },
];

/** Text into HTML: every name and reason comes from data. */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * The brand files, served as plain files from docs/brand/ (#156): public, and outside the MIT-licensed code
 * (README, Licence). The page links them and never carries a copy.
 */
export const BRAND = {
  logo: '/brand/logo-colour.svg',
  touchIcon: '/brand/app-icon-180.png',
  icon: '/brand/app-icon-192.png',
  manifest: '/brand/manifest.webmanifest',
};

/** The logo; decorative next to the written name, so no alternative text. */
const logo = (size: number) => `<img class="logo" src="${BRAND.logo}" width="${size}" height="${size}" alt="">`;

/** The small logo and name. Two copies on top of each other: one shows as you swipe away from Best, one as Best's big header scrolls up. */
const brand = (copy: 'swipe' | 'fold') =>
  `<span class="brand ${copy}"${copy === 'fold' ? ' aria-hidden="true"' : ''}>${logo(30)}<span class="name">powdog</span></span>`;

/**
 * The fixed top bar (#162): the small brand and one tab per screen, its underline following the swipe.
 * The tabs jump straight to a screen; the best pick's mode has a dot (#155), "best" for screen readers.
 */
function topBar(winner: Mode | null): string {
  const links = SCREENS.map((s, i) =>
    s.id === winner ? `<a href="#${s.id}" class="t${i} win">${s.label}<span class="sr"> (best)</span></a>` : `<a href="#${s.id}" class="t${i}">${s.label}</a>`,
  ).join('');
  return `<header class="top"><div class="brands">${brand('swipe')}${brand('fold')}</div><nav class="tabs" aria-label="Screens">${links}<span class="line" aria-hidden="true"></span></nav></header>`;
}

/** The fixed bottom bar: the run status and the dots, their pill following the swipe. */
function bottomBar(v: LatestView): string {
  const run = `Run ${esc(timeLabel(Date.parse(v.runAt), ZONE))} · ${v.ageHours} h ago`;
  const spans = SCREENS.map(() => '<span></span>').join('');
  return `<footer class="bottom"><p class="run">${run}</p><div class="dots" aria-hidden="true">${spans}<i class="pill"></i></div></footer>`;
}

/** A screen's own name, shown only where the bars can't follow the swipe (no scroll-driven animations). */
const where = (label: string) => `<h2 class="where">${label}</h2>`;

/** The best pick's card: where, when, how sure, and why. */
function bestCard(best: Best, v: LatestView): string {
  const s: Score = best.score;
  const name = esc(v.spotNames[s.spotId] ?? s.spotId);
  const worth = s.score >= WORTH_GOING_FROM ? 'Worth going' : `Under ${WORTH_GOING_FROM}: not worth a trip yet`;
  const reasons = s.reasons.map((r) => `<li>${esc(r)}</li>`).join('');
  // The confidence word is in the top line; here only why it isn't high, as the design has it.
  const why = s.confidenceWhy ? `<li class="muted">${esc(s.confidenceWhy)}</li>` : '';
  return `<article class="card best">
<p class="kicker"><span>Best · ${esc(dayLabel(best.date))} · ${esc(MODE_TITLE[best.mode])}</span><span class="conf ${s.confidence}">${s.confidence} confidence</span></p>
<div class="headline"><h1>${name}</h1><span class="score">${s.score}</span></div>
<p class="muted">${worth}</p>
<ul class="reasons">${reasons}${why}</ul>
</article>`;
}

/** No best pick: none worth showing, or an out-of-date run, which never has one (ADR 0012). */
const noBestCard = (v: LatestView) =>
  `<article class="card best"><h1>${v.outOfDate ? 'No current pick' : 'Nothing to pick'}</h1><p class="muted">${
    v.outOfDate ? `The last run is over ${OUT_OF_DATE_HOURS} h old: no pick is shown as the best.` : 'No spot scores for today or tomorrow.'
  }</p></article>`;

/** The snow mark, in the snow colour (the menu bar's ❄, drawn so it looks the same on every phone). */
const SNOWFLAKE =
  '<svg class="flake" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 2v20M4.9 7l14.2 10M4.9 17L19.1 7"/></svg>';

/** The snow coming, in short: the ❄ snowfalls (days 1–3), then the likeliest plan-ahead windows; it leads to the Snow screen (#154). */
function snowTeaser(v: LatestView): string {
  const bar = DEFAULT_SCORING.planAhead.minCm48h;
  const lines = [
    ...(v.snow ?? []).slice(0, 2).map((f) => `<li><b>${esc(f.range)}</b> ${esc(snowfallAmount(f))} · ${esc(snowfallDays(f))}</li>`),
    ...(v.planAhead?.windows ?? [])
      .slice(0, 2)
      .map((w) => `<li><b>${esc(w.range)}</b> ${w.chancePct}% of ${bar}+ cm, most runs ${w.lo}–${w.hi} cm · ${esc(daysLabel(w.from, w.until))}</li>`),
  ];
  if (!lines.length) return '';
  // The mark on the left, the heading and the lines beside it, as in the design.
  // No aria-label: on a link it would replace the name, and screen readers would skip the lines (#164 review).
  return `<a class="card snow" href="#snow">${SNOWFLAKE}<div><h2>Snow coming</h2><ul>${lines.join('')}</ul></div><span class="go" aria-hidden="true">›</span></a>`;
}

/** The days the Snow screen's strips cover, today first: as far as the ensemble reads (#154). */
const STRIP_DAYS = DEFAULT_SCORING.planAhead.days;
/** The local date `n` days after `date` (YYYY-MM-DD). */
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const NARROW_DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow', timeZone: 'UTC' });
const between = (date: string, x: { from: string; until: string }) => date >= x.from && date <= x.until;
const days = (x: { from: string; until: string }) => (x.from === x.until ? dayLabel(x.from) : daysLabel(x.from, x.until));

/** One range on the Snow screen: its snowfall in the forecast, its likeliest plan-ahead window, or both. */
interface RangeSnow {
  range: string;
  fall?: Snowfall;
  window?: SnowWindow;
}

/** One card per range: the forecast's snowfalls first (the most snow first), then the windows by chance. */
function byRange(v: LatestView): RangeSnow[] {
  const out = new Map<string, RangeSnow>();
  for (const fall of v.snow ?? []) out.set(fall.range, { range: fall.range, fall });
  for (const window of v.planAhead?.windows ?? []) out.set(window.range, { ...(out.get(window.range) ?? { range: window.range }), window });
  return [...out.values()];
}

/** The days something was read for, first and last (local dates). */
interface Read {
  first: string;
  last: string;
}

/**
 * The days anything was read for: the forecast's days 1–3, unless the run is out of date and carries
 * none, then plan ahead's, up to the ensemble's last day. A strip's other days are drawn hollow, never
 * as "no snow" (#164 review).
 */
function daysRead(v: LatestView, today: string): Read {
  const { days, fromDay } = DEFAULT_SCORING.planAhead;
  return {
    first: v.outOfDate ? addDays(today, fromDay - 1) : today,
    last: v.planAhead ? addDays(localDate(Date.parse(v.planAhead.at), ZONE), days - 1) : addDays(today, fromDay - 2),
  };
}

/**
 * A range's days as a strip, one cell per day under the screen's day axis: solid on the forecast's
 * snowfall, shaded by chance on the plan-ahead window, hollow outside what was `read`. Hidden from screen
 * readers: the card's text says the same. Spans, as everything inside a `<summary>` must be.
 */
function strip(r: RangeSnow, today: string, read: Read): string {
  const cells = Array.from({ length: STRIP_DAYS }, (_, i) => {
    const date = addDays(today, i);
    if (r.fall && between(date, r.fall)) return '<i class="fall"></i>';
    if (r.window && between(date, r.window)) return `<i class="chance" style="--p:${r.window.chancePct}%"></i>`;
    return between(date, { from: read.first, until: read.last }) ? '<i></i>' : '<i class="unread"></i>';
  });
  return `<span class="strip" aria-hidden="true">${cells.join('')}</span>`;
}

/** The day axis the strips share: each day's initial and date. */
function dayAxis(today: string): string {
  const cells = Array.from({ length: STRIP_DAYS }, (_, i) => {
    const date = addDays(today, i);
    return `<i>${NARROW_DAY.format(new Date(`${date}T12:00:00Z`))}<b>${Number(date.slice(8))}</b></i>`;
  });
  return `<div class="strip axis" aria-hidden="true">${cells.join('')}</div>`;
}

/** A range's card: chance and amount together; tapped, it opens in place on the spot and the figures behind them. */
function rangeCard(r: RangeSnow, v: LatestView, today: string, read: Read): string {
  const bar = DEFAULT_SCORING.planAhead.minCm48h;
  const name = (spotId: string) => esc(v.spotNames[spotId] ?? spotId);
  const lines: string[] = [];
  const detail: string[] = [];
  if (r.fall) {
    const f = r.fall;
    lines.push(`<span><b>${esc(snowfallAmount(f))}</b> · ${esc(days(f))}</span>`);
    const models = Object.entries(f.byModel).map(([m, cm]) => `${esc(MODEL_LABELS[m as Model] ?? m)} ${Math.round(cm!)} cm`);
    detail.push(`<li>Forecast, heaviest at ${name(f.spotId)}: about ${Math.round(f.cm)} cm</li>`);
    if (models.length) detail.push(`<li class="muted">${models.join(' · ')}</li>`);
  }
  if (r.window) {
    const w = r.window;
    lines.push(`<span><b>${w.chancePct}% · ${w.lo}–${w.hi} cm</b> · ${esc(days(w))}</span>`);
    detail.push(`<li>Plan ahead at ${name(w.spotId)}: ${w.chancePct}% of ${w.runs} runs bring ${bar}+ cm</li>`, `<li class="muted">Most runs ${w.lo}–${w.hi} cm over the two days</li>`);
  }
  // Only phrasing content in the summary (#164 review): the lines and the strip are spans shown as blocks.
  return `<details class="card range"><summary><span class="head"><b>${esc(r.range)}</b><span class="chev" aria-hidden="true">›</span></span><span class="lines">${lines.join('')}</span>${strip(r, today, read)}</summary><ul class="detail">${detail.join('')}</ul></details>`;
}

/**
 * The Snow screen (#154): one card per range with the snow coming, over a shared day axis, today first;
 * days 1–3 from the forecast, then plan ahead's chances from ECMWF's ensemble.
 */
function snowScreen(v: LatestView, today: string): string {
  const bar = DEFAULT_SCORING.planAhead.minCm48h;
  const ranges = byRange(v);
  const read = daysRead(v, today);
  // An out-of-date run carries no snowfalls (serve.ts): say so, never "no big snowfall" (#164 review).
  const forecast = v.outOfDate ? 'the forecast’s snowfalls aren’t shown' : 'no big snowfall in the forecast';
  const warn = v.outOfDate ? `<p class="warn">Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old, so the forecast’s snowfalls aren’t shown.</p>\n` : '';
  const none = `${forecast[0]!.toUpperCase()}${forecast.slice(1)}${v.planAhead ? `, and no ${bar}+ cm likely in ECMWF’s ensemble outlook` : ''}.`;
  const cards = ranges.length ? ranges.map((r) => rangeCard(r, v, today, read)).join('\n') : `<p class="card">${none}</p>`;
  const shaded = v.planAhead
    ? `Shaded: the chance of ${bar}+ cm over two days, from ECMWF’s ensemble, read ${esc(timeLabel(Date.parse(v.planAhead.at), ZONE))}: a coarse outlook.`
    : 'Plan ahead isn’t available now: ECMWF’s ensemble is read once a day.';
  return `<section class="screen" id="snow" aria-label="Snow"><div class="content">
${where('Snow')}${warn}${dayAxis(today)}
${cards}
<p class="note muted">${v.outOfDate ? '' : 'Solid: the forecast’s snowfall. '}${shaded}</p>
</div></section>`;
}

/** A reason, marked not current when the run is out of date and it's a safety note (`isSafetyNote`, ADR 0012). */
const reasonText = (s: Score, i: number, stale: string | null) =>
  stale && isSafetyNote(s, i) ? `${esc(s.reasons[i]!)} <span class="muted">(not current, ${esc(stale)})</span>` : esc(s.reasons[i]!);

/**
 * A score's reasons as scoring put them, the avalanche line first, marked as the menu bar marks them on an
 * out-of-date run. Then why confidence isn't high.
 */
function reasonList(s: Score, stale: string | null, from = 0): string {
  const items = s.reasons.map((_, i) => `<li>${reasonText(s, i, stale)}</li>`).slice(from);
  if (s.confidenceWhy) items.push(`<li class="muted">${s.confidence} confidence: ${esc(s.confidenceWhy)}</li>`);
  return items.length ? `<ul class="reasons">${items.join('')}</ul>` : '';
}

/** One of the day's other spots: name, score and how sure; it opens on its reasons. */
const otherSpot = (s: Score, v: LatestView, stale: string | null) =>
  `<details class="row"><summary>${esc(v.spotNames[s.spotId] ?? s.spotId)} <span class="muted">${s.score} · <span class="conf ${s.confidence}">${s.confidence}</span></span></summary>${reasonList(s, stale)}</details>`;

/** A near miss: the score it would have had and the rules that put it out, the rest of its reasons inside. */
function nearMiss(s: Score, v: LatestView, stale: string | null): string {
  const would = s.scoreIfAllowed === null ? '' : ` (${s.scoreIfAllowed})`;
  const why = s.reasons.slice(0, s.failedRules).map((_, i) => reasonText(s, i, stale)).join(' · ');
  return `<details class="row"><summary>${esc(v.spotNames[s.spotId] ?? s.spotId)}${would} <span class="muted">out: ${why}</span></summary>${reasonList(s, stale, s.failedRules)}</details>`;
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
  const head = lead
    ? `<span class="kicker"><span>${when}</span><span class="conf ${lead.confidence}">${lead.confidence} confidence</span></span><span class="headline"><b class="spot">${esc(v.spotNames[lead.spotId] ?? lead.spotId)}</b><span class="score">${lead.score}</span></span>`
    : `<span class="kicker"><span>${when}</span></span><span class="nothing muted">Nothing worth going for</span>`;
  const body = [
    lead ? reasonList(lead, stale) : '',
    others.length ? `<div class="sub"><h3>Other spots</h3>${others.map((s) => otherSpot(s, v, stale)).join('')}</div>` : '',
    day.nearMisses.length ? `<div class="sub"><h3>Near misses</h3>${day.nearMisses.map((s) => nearMiss(s, v, stale)).join('')}</div>` : '',
  ].join('');
  if (!body) return `<div class="card day">${head}</div>`;
  return `<details class="card day"><summary>${head}</summary>${body}</details>`;
}

/** A mode's screen (#155): its full title, then a card per day from today. */
function modeScreen(mode: Mode, days: DayPicks[], best: Best | null, v: LatestView): string {
  const stale = v.outOfDate ? `run of ${timeLabel(Date.parse(v.runAt), ZONE)}` : null;
  const warn = v.outOfDate ? `<p class="warn">Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old. No pick is the best, and the safety notes aren’t current.</p>` : '';
  const cards = days.length ? days.map((d) => dayCard(d, mode, best, v, stale)).join('\n') : '<p class="card muted">Nothing worth going for.</p>';
  return `<section class="screen" id="${mode}" aria-label="${MODE_TITLE[mode]}"><div class="content">
<h2 class="title">${MODE_TITLE[mode]}</h2>${warn}
${cards}
</div></section>`;
}

function bestScreen(v: LatestView, best: Best | null): string {
  const notes = [
    v.outOfDate ? `<p class="warn">Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old. No pick is the best.</p>` : '',
    v.homeBase ? '' : '<p class="muted">No home base: the drive doesn’t count (dog and piste days).</p>',
  ].join('');
  // The big header folds into the top bar as this screen scrolls up; the snow coming sits above the best
  // pick, where a phone shows it without scrolling (#162).
  return `<section class="screen" id="best" aria-label="Best"><div class="content">
<div class="hero">${logo(96)}<span class="name">powdog</span></div>
${notes}${snowTeaser(v)}${best ? bestCard(best, v) : noBestCard(v)}
</div></section>`;
}

/** A list that opens in place; a plain line when there's nothing in it. */
function openable(title: string, items: string[], empty: string): string {
  if (!items.length) return `<p class="row">${empty}</p>`;
  return `<details class="row"><summary>${title} <span class="muted">${items.length}</span></summary><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></details>`;
}

function moreScreen(v: LatestView): string {
  const coverage = coverageLines(v.coverage ?? [], v.spotNames, ZONE);
  return `<section class="screen" id="more" aria-label="More"><div class="content">
${where('More')}<div class="card list">${openable('Data problems', v.problems.slice(0, 40), 'No data problems')}${openable('Model coverage', coverage, 'Every model covers every spot')}</div>
<p class="about">${logo(28)}<span>powdog · <a href="${README}">How it works</a></span></p>
</div></section>`;
}

/** A dot in the bottom bar and the gap between two, in px: the pill moves one of each per screen. */
const DOT = 8;
const DOT_GAP = 8;
/** The pill's width, centred over its dot. */
const PILL = 18;

const CSS = `
:root{--bg:#f6f4ef;--card:#fff;--ink:#1f2329;--muted:#4a5058;--line:#e2ddd2;--accent:#a9875b;--snow:#2f6fb0;--snow-bg:#eef4fa;--low:#c0392b;--medium:#8a6500;--high:#2e7d4f;--dot:#c9c3b6;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#15181c;--card:#1f2329;--ink:#eef0f2;--muted:#c8ccd2;--line:#343a42;--accent:#dcc08f;--snow:#7fb8e8;--snow-bg:#1b2836;--low:#ff7b6b;--medium:#f0c05a;--high:#6fd09a;--dot:#4a5058}}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:15px/1.4 -apple-system,system-ui,Roboto,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}
body.app{display:flex;flex-direction:column;height:100dvh;overflow:hidden}
.top,.bottom{flex:none;width:100%;max-width:480px;margin:0 auto;background:var(--bg)}
.top{padding:calc(env(safe-area-inset-top) + 10px) 16px 0;border-bottom:1px solid var(--line)}
.brands{position:relative;height:34px}
.brand{position:absolute;inset:0;display:flex;align-items:center;gap:8px}
.brand .name{font-size:20px;font-weight:800;letter-spacing:-.01em}
.tabs{position:relative;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;font-size:13px;text-align:center}
.tabs a{padding:10px 2px;color:var(--muted);text-decoration:none;font-weight:600}
.tabs .line{position:absolute;left:0;bottom:-1px;height:2px;background:var(--ink)}
.screens{flex:1 1 auto;min-height:0;display:flex;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;scroll-behavior:smooth;scrollbar-width:none}
.screens::-webkit-scrollbar{display:none}
.screen{flex:0 0 100%;overflow-x:hidden;overflow-y:auto;overscroll-behavior-y:contain;scroll-snap-align:start;scroll-snap-stop:always}
.content{max-width:480px;min-height:100%;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:14px}
.content>*{flex:none}
.hero{display:flex;align-items:center;justify-content:space-between;padding:4px 4px 0}
.hero .name{font-size:34px;font-weight:800;letter-spacing:-.02em}
.where{display:none;margin:0;font-size:20px}
body>main{padding:16px}
.card{background:var(--card);border-radius:18px;padding:18px}
.kicker{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 8px;margin:0;font-size:13px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.conf{font-weight:600;text-transform:none;letter-spacing:0}
.conf.low{color:var(--low)}.conf.medium{color:var(--medium)}.conf.high{color:var(--high)}
.headline{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;margin-top:12px}
h1{margin:0;font-size:32px;line-height:1.1;font-weight:800;letter-spacing:-.01em}
.score{font-size:56px;line-height:1;font-weight:800;color:var(--accent)}
.muted{color:var(--muted)}
.card p.muted{margin:8px 0 0;font-size:14px}
.reasons{margin:16px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px}
.snow{background:var(--snow-bg);display:flex;align-items:center;gap:14px;padding:16px;color:inherit;text-decoration:none}
.snow>div{flex:1}
.go,.chev{color:var(--muted);font-size:22px;line-height:1}
.range{padding:16px 18px}
.range summary{list-style:none;font-weight:400}
.range summary::-webkit-details-marker{display:none}
.head{display:flex;justify-content:space-between;align-items:center;font-size:16px}
.chev{transition:transform .2s}
.range[open] .chev{transform:rotate(90deg)}
.lines,.detail{margin:6px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:2px;font-size:14px}
.lines b{color:var(--snow);font-weight:600}
.range .detail{margin-top:12px;padding-top:10px;border-top:1px solid var(--line);gap:4px}
.strip{display:grid;grid-template-columns:repeat(${STRIP_DAYS},1fr);gap:3px;margin-top:12px}
.strip i{height:10px;border-radius:3px;background:var(--line)}
.strip i.fall{background:var(--snow)}
.strip i.chance{background:color-mix(in srgb,var(--snow) var(--p),var(--line))}
.strip i.unread{background:none;box-shadow:inset 0 0 0 1px var(--line)}
.axis{margin:0;padding:0 18px;font-size:11px;line-height:1.2;color:var(--muted);text-align:center}
.axis i{height:auto;background:none;font-style:normal}
.axis b{display:block;font-weight:400}
.note{font-size:13px}
.tabs a.win::after{content:'';display:inline-block;width:6px;height:6px;margin-left:3px;border-radius:3px;background:var(--accent);vertical-align:middle}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.title{margin:0;font-size:20px}
.day{padding:16px 18px}
.day summary{list-style:none;font-weight:400}
.day summary::-webkit-details-marker{display:none}
.day .headline{margin-top:6px}
.day .spot{font-size:22px;font-weight:800;line-height:1.15}
.day .score{font-size:36px}
.day[open] .headline{padding-bottom:4px}
.nothing{display:block;margin-top:6px}
.chip{margin-left:4px;padding:1px 6px;border-radius:6px;background:var(--accent);color:var(--card);font-size:11px;letter-spacing:.05em}
.day .reasons{margin-top:12px;font-size:14px}
.sub{margin-top:14px}
.sub h3{margin:0 0 2px;font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.sub .row{padding:10px 0;min-height:0}
.sub .row:first-of-type{border-top:0}
.sub summary{font-weight:600}
.sub .reasons{margin-top:8px}
.snow h2{margin:0 0 6px;font-size:16px}
.flake{color:var(--snow);flex:none}
.snow ul{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;font-size:14px}
.snow b{color:var(--snow);font-weight:600}
.warn{margin:0;padding:12px 14px;border-radius:12px;background:#c0392b;color:#fff;font-weight:600}
.content>p.muted{margin:0}
.list{padding:0;overflow:hidden}
.row{display:block;margin:0;padding:14px 16px;min-height:48px;border-top:1px solid var(--line)}
.row:first-child{border-top:0}
summary{cursor:pointer;font-weight:600}
details ul{margin:10px 0 0;padding-left:18px;display:flex;flex-direction:column;gap:6px;font-size:14px}
.about{display:flex;align-items:center;justify-content:center;gap:8px;margin:auto 0 0;font-size:13px;color:var(--muted)}
.about a{color:var(--snow)}
.bottom{padding:8px 16px calc(env(safe-area-inset-bottom) + 14px);border-top:1px solid var(--line)}
.run{margin:0 0 10px;text-align:center;font-size:13px;color:var(--muted)}
.dots{position:relative;display:flex;justify-content:center;gap:${DOT_GAP}px;width:max-content;margin:0 auto}
.dots span{width:${DOT}px;height:${DOT}px;border-radius:${DOT / 2}px;background:var(--dot)}
.dots .pill{position:absolute;left:${-(PILL - DOT) / 2}px;top:0;width:${PILL}px;height:${DOT}px;border-radius:${DOT / 2}px;background:var(--ink)}
`;

/** A swipe position as a keyframe percentage: screen `i` of `n` is at i ÷ (n − 1). */
const at = (i: number, n: number) => `${n > 1 ? Math.round((i / (n - 1)) * 1000) / 10 : 0}%`;

/**
 * The motion (#162), all driven by scrolling, none by time and no script: `--swipe` is how far the screens
 * have been swiped, `--hero` how far Best's big header has scrolled out of sight. The tab underline and the
 * dot pill move with the swipe; each tab is darkest when its screen is in place; the small brand fades in
 * as you swipe away from Best (one copy) or as Best's big header scrolls up under the bar (the other), the
 * way a phone's own apps fold a large title. Older browsers skip all of it: the underline and pill sit hidden, the small brand shows,
 * and each screen names itself.
 */
function motionCss(screens: readonly Screen[]): string {
  const n = screens.length;
  const tabColour = screens.map((_, i) => {
    const frames = [`${at(i, n)}{color:var(--ink)}`];
    if (i > 0) frames.unshift(`${at(i - 1, n)}{color:var(--muted)}`);
    if (i < n - 1) frames.push(`${at(i + 1, n)}{color:var(--muted)}`);
    return `@keyframes tab${i}{${frames.join('')}}.tabs .t${i}{animation:tab${i} linear both;animation-timeline:--swipe}`;
  }).join('\n');
  // The bars sit outside .screens and .hero, so they need timeline-scope too (Chrome 116, one after 115).
  const motion = '(animation-timeline: scroll()) and (timeline-scope: none)';
  return `
@supports ${motion}{
body.app{timeline-scope:--swipe,--hero}
.screens{scroll-timeline:--swipe x}
.hero{view-timeline:--hero block}
.tabs .line{width:calc(100% / ${n});animation:line linear both;animation-timeline:--swipe}
@keyframes line{from{transform:translateX(0)}to{transform:translateX(${(n - 1) * 100}%)}}
.dots .pill{animation:pill linear both;animation-timeline:--swipe}
@keyframes pill{from{transform:translateX(0)}to{transform:translateX(${(n - 1) * (DOT + DOT_GAP)}px)}}
${tabColour}
.brand.swipe{animation:show linear both;animation-timeline:--swipe;animation-range:0% ${at(1, n)}}
.brand.fold{animation:show linear both;animation-timeline:--hero;animation-range:exit 50% exit 100%}
@keyframes show{from{opacity:0}to{opacity:1}}
}
@supports not (${motion}){
.tabs .line,.dots .pill{display:none}
.where{display:block}
.brand.fold{display:none}
}`;
}

/**
 * The whole page for one user's view. Days before today (Warsaw) are left out, as in the menu bar, so the
 * best pick is never yesterday's.
 */
export function renderPage(v: LatestView, now: number): string {
  const today = localDate(now, ZONE);
  const days = Object.fromEntries(MODES.filter((m) => v.modes[m] !== undefined).map((m) => [m, v.modes[m].filter((d) => d.date >= today)])) as Partial<
    Record<Mode, DayPicks[]>
  >;
  const best = v.outOfDate ? null : bestPick(days, WORTH_GOING_FROM);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#f6f4ef" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#15181c" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-title" content="powdog">
<link rel="icon" href="${BRAND.icon}">
<link rel="apple-touch-icon" href="${BRAND.touchIcon}">
<link rel="manifest" href="${BRAND.manifest}">
<title>powdog</title>
<style>${CSS}${motionCss(SCREENS)}</style>
</head>
<body class="app">
${topBar(best?.mode ?? null)}
<div class="screens">
${bestScreen(v, best)}
${snowScreen(v, today)}
${MODES.map((m) => modeScreen(m, days[m] ?? [], best, v)).join('\n')}
${moreScreen(v)}
</div>
${bottomBar(v)}
</body>
</html>
`;
}

/** The page when no run is stored yet: the frame's look, one line. */
export function renderNoRun(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>powdog</title><style>${CSS}</style></head><body><main><p class="card">No run stored yet: the first collector run fills this page.</p></main></body></html>
`;
}
