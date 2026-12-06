// The phone page (#150, ADR 0002): one user's view of the latest run as one HTML page, built by the Worker.
// Plain TypeScript, no I/O; no framework, no build step, no script in the page.
//
// Screens side by side, swiped left and right (CSS scroll snap), in a fixed order: the menu bar's, so a
// screen is always the same number of swipes away. Each screen carries the tab strip with itself marked
// and the dots, so nothing needs a script to follow the swipe. The header, tabs and footer stay in place
// and only the cards between them scroll (#157), as in an app. This step has Best and More; Snow and one
// screen per mode follow.

import { coverageLines } from '../core/coverage.ts';
import { MODE_TITLE, dayLabel, daysLabel, localDate, timeLabel } from '../core/labels.ts';
import { type Best, bestPick } from '../core/precedence.ts';
import { DEFAULT_SCORING, MODES, type Mode, type Score } from '../core/scoring/index.ts';
import { type DayPicks, type LatestView, OUT_OF_DATE_HOURS } from '../core/serve.ts';
import { snowfallAmount, snowfallDays } from '../core/snow-alerts.ts';

const ZONE = DEFAULT_SCORING.daytime.timeZone;
/** Worth going for: the same bar as a pick alert and the menu bar's filled circle. */
const WORTH_GOING_FROM = DEFAULT_SCORING.alerts.minScore;
/** Where "How it works" leads. */
const README = 'https://github.com/adamchrabaszcz/powdog#readme';

interface Screen {
  id: string;
  label: string;
}
const SCREENS: Screen[] = [
  { id: 'best', label: 'Best' },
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

function tabs(current: string): string {
  const links = SCREENS.map((s) => `<a href="#${s.id}"${s.id === current ? ' aria-current="page"' : ''}>${s.label}</a>`).join('');
  return `<nav class="tabs" aria-label="Screens">${links}</nav>`;
}

function dots(current: string): string {
  const at = SCREENS.findIndex((s) => s.id === current);
  const spans = SCREENS.map((_, i) => `<span${i === at ? ' class="on"' : ''}></span>`).join('');
  return `<div class="dots" aria-label="Screen ${at + 1} of ${SCREENS.length}">${spans}</div>`;
}

/** The smaller header on every screen but the first. */
const smallHeader = (v: LatestView) =>
  `<header class="bar">${logo(34)}<span class="name">powdog</span><span class="muted">${esc(timeLabel(Date.parse(v.runAt), ZONE))}</span></header>`;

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

/** The snow coming, in short: the ❄ snowfalls (days 1–3), then the likeliest plan-ahead windows. */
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
  return `<section class="card snow" aria-label="Snow coming">${SNOWFLAKE}<div><h2>Snow coming</h2><ul>${lines.join('')}</ul></div></section>`;
}

function bestScreen(v: LatestView, best: Best | null): string {
  const notes = [
    v.outOfDate ? `<p class="warn">Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old. No pick is the best.</p>` : '',
    v.homeBase ? '' : '<p class="muted">No home base: the drive doesn’t count (dog and piste days).</p>',
  ].join('');
  const run = `Run ${esc(timeLabel(Date.parse(v.runAt), ZONE))} · ${v.ageHours} h ago`;
  return `<section class="screen" id="best" aria-label="Best">
<header class="hero">${logo(96)}<span class="name">powdog</span></header>
${tabs('best')}
<main>${notes}${best ? bestCard(best, v) : noBestCard(v)}${snowTeaser(v)}</main>
<footer><p class="run">${run}</p>${dots('best')}</footer>
</section>`;
}

/** A list that opens in place; a plain line when there's nothing in it. */
function openable(title: string, items: string[], empty: string): string {
  if (!items.length) return `<p class="row">${empty}</p>`;
  return `<details class="row"><summary>${title} <span class="muted">${items.length}</span></summary><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></details>`;
}

function moreScreen(v: LatestView): string {
  const coverage = coverageLines(v.coverage ?? [], v.spotNames, ZONE);
  return `<section class="screen" id="more" aria-label="More">
${smallHeader(v)}
${tabs('more')}
<main><div class="card list">${openable('Data problems', v.problems.slice(0, 40), 'No data problems')}${openable('Model coverage', coverage, 'Every model covers every spot')}</div>
<p class="about">${logo(28)}<span>powdog · <a href="${README}">How it works</a></span></p></main>
<footer>${dots('more')}</footer>
</section>`;
}

const CSS = `
:root{--bg:#f6f4ef;--card:#fff;--ink:#1f2329;--muted:#4a5058;--line:#e2ddd2;--accent:#a9875b;--snow:#2f6fb0;--snow-bg:#eef4fa;--low:#c0392b;--medium:#8a6500;--high:#2e7d4f;--dot:#c9c3b6;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--bg:#15181c;--card:#1f2329;--ink:#eef0f2;--muted:#c8ccd2;--line:#343a42;--accent:#dcc08f;--snow:#7fb8e8;--snow-bg:#1b2836;--low:#ff7b6b;--medium:#f0c05a;--high:#6fd09a;--dot:#4a5058}}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:15px/1.4 -apple-system,system-ui,Roboto,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}
.screens{display:flex;height:100dvh;overflow-x:auto;overflow-y:hidden;scroll-snap-type:x mandatory;scroll-behavior:smooth;scrollbar-width:none}
.screens::-webkit-scrollbar{display:none}
.screen{flex:0 0 100%;height:100%;overflow:hidden;scroll-snap-align:start;display:flex;flex-direction:column;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}
.screen>*{width:100%;max-width:480px;margin-left:auto;margin-right:auto;flex:none}
.hero{display:flex;align-items:center;justify-content:space-between;padding:20px 20px 4px}
.hero .name{font-size:34px;font-weight:800;letter-spacing:-.02em}
.bar{display:flex;align-items:center;gap:8px;padding:16px 16px 0}
.bar .name{flex:1;font-size:20px;font-weight:800;letter-spacing:-.01em}
.tabs{display:flex;justify-content:space-around;padding:6px 16px 0;border-bottom:1px solid var(--line);font-size:13px}
.tabs a{padding:10px 4px;color:var(--muted);text-decoration:none}
.tabs a[aria-current]{color:var(--ink);font-weight:700;box-shadow:inset 0 -2px 0 var(--ink)}
.screen>main{flex:1 1 auto;min-height:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior-y:contain;padding:16px;display:flex;flex-direction:column;gap:14px}
.screen>main>*{flex:none}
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
.snow{background:var(--snow-bg);display:flex;align-items:center;gap:14px;padding:16px}
.snow h2{margin:0 0 6px;font-size:16px}
.flake{color:var(--snow);flex:none}
.snow ul{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:4px;font-size:14px}
.snow b{color:var(--snow);font-weight:600}
.warn{margin:0;padding:12px 14px;border-radius:12px;background:#c0392b;color:#fff;font-weight:600}
main>p.muted{margin:0}
.list{padding:0;overflow:hidden}
.row{display:block;margin:0;padding:14px 16px;min-height:48px;border-top:1px solid var(--line)}
.row:first-child{border-top:0}
summary{cursor:pointer;font-weight:600}
details ul{margin:10px 0 0;padding-left:18px;display:flex;flex-direction:column;gap:6px;font-size:14px}
.about{display:flex;align-items:center;justify-content:center;gap:8px;margin:auto 0 0;font-size:13px;color:var(--muted)}
.about a{color:var(--snow)}
footer{padding:8px 16px 22px}
.run{margin:0 0 10px;text-align:center;font-size:13px;color:var(--muted)}
.dots{display:flex;justify-content:center;gap:8px}
.dots span{width:8px;height:8px;border-radius:4px;background:var(--dot)}
.dots span.on{width:18px;background:var(--ink)}
`;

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
<style>${CSS}</style>
</head>
<body>
<div class="screens">
${bestScreen(v, best)}
${moreScreen(v)}
</div>
</body>
</html>
`;
}

/** The page when no run is stored yet: the frame's look, one line. */
export function renderNoRun(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>powdog</title><style>${CSS}</style></head><body><main><p class="card">No run stored yet: the first collector run fills this page.</p></main></body></html>
`;
}
