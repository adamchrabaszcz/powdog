// The public landing page (#259, ADR 0019): what powdog is and how to set it up, at `/`, for anyone before
// signing in; the app is at `/app`. Fixed words and one sample card, drawn with the real card pictures from
// made-up data: no user, no run, nothing read. No script at all. Plain TypeScript, no I/O.

import type { DayFacts, SnowFacts } from '../core/day-facts.ts';
import { MODE_NAME } from '../core/labels.ts';
import { type AvalancheLevel, type Confidence, MODES } from '../core/scoring/index.ts';
import { ASK_PATH } from './ask-page.ts';
import { esc, head, logo } from './html.ts';
import { SOURCES } from './more-screen.ts';
import { CSS, LANDING_CSS } from './style.ts';
import { RIDGE, avalancheMark, chipRow, confidenceDots, factChips, gauge, icon } from './visuals.ts';

/** Where the app is: everything behind the sign-in (ADR 0019). */
export const APP_PATH = '/app';

/** The web app manifest's description, word for word (a test keeps them in step). */
export const TAGLINE = 'A free powder radar: the best spot for today or tomorrow, and the snow coming.';

const REPO = 'https://github.com/adamchrabaszcz/powdog';
/** The menu bar guide: what a Mac needs and how to set it up. */
const MENU_BAR = `${REPO}/blob/main/docs/menubar.md`;

/**
 * The sample card's day: made up but plausible (a lift powder Saturday at Czarna Góra after a snowy night),
 * nobody's data and no run's. Only what the card's pictures read.
 */
const SAMPLE = {
  spot: 'Czarna Góra',
  // Shown as an example, never as a day (#261 review): on a public page with no run behind it, a weekday and a
  // level could read as a current forecast and a current avalanche rating.
  day: 'Example',
  score: 82,
  confidence: 'medium',
  avalancheLevel: 1,
  facts: { cloudPct: 10, sunFrom: 9.5, sunTo: 13.5, sunPct: 90, windKmh: 12, gustKmh: 25, tempMinC: -7, tempMaxC: -3, snowingCm: 0, rainMm: 0, snow: {} },
  snow: { freshCm: 18, quality: 'light', surface: 'powder', crust: false, newSnowOnCrust: false, rainOnSnow: false, windPacked: false, depthCm: 45, depthState: 'enough' },
} as const satisfies { spot: string; day: string; score: number; confidence: Confidence; avalancheLevel: AvalancheLevel; facts: DayFacts; snow: SnowFacts };

/** The sample as a mode screen's closed day card: its day, how sure, the spot, the gauge and the day's icons. */
const sampleCard = () =>
  `<div class="card day sample" aria-label="An example day"><span class="kicker"><span class="modeline">${icon('lift', 16)}${MODE_NAME.lift} · ${SAMPLE.day}</span>${confidenceDots(SAMPLE.confidence)}</span>` +
  `<span class="headline"><span><b class="spot">${esc(SAMPLE.spot)}</b></span>${gauge(SAMPLE.score, 72)}</span>` +
  `${chipRow(factChips(SAMPLE.avalancheLevel, { ...SAMPLE.facts, snow: { flat: SAMPLE.snow } }, SAMPLE.snow, undefined))}` +
  `<p class="muted example">${EXAMPLE_NOTE}</p></div>`;

/** Said on the sample card, in view: it's made up (#261 review). */
export const EXAMPLE_NOTE = 'An example day, not a forecast';

/** What powdog does, a picture and a line each. */
const WHAT = [
  [`<span class="modes">${MODES.map((m) => icon(m)).join('')}</span>`, 'Lift powder, splitboard, dog tours and sunny piste days'],
  [confidenceDots('medium'), 'A score out of 100, with how sure the forecast is'],
  [avalancheMark(2, 20), 'The avalanche bulletin, always shown'],
  [icon('fresh'), 'Free, from open forecasts and data'],
] as const;

/** Only accepted people can sign in (#270, ADR 0020): the sign-in step links the ask page, so a stranger knows how to get a code. */
const SIGN_UP_NOTE = `<a href="${ASK_PATH}">Ask for access →</a>`;

/**
 * The two ways in (#281, #422): asking for access first, the big filled button, as a stranger taps the first one and
 * Open powdog sends no code to an email not accepted yet; then Open powdog, the same size, outlined, saying so on itself.
 */
const HERO_BUTTONS = `<a class="cta" href="${ASK_PATH}">Ask for access</a><a class="cta cta-in" href="${APP_PATH}">Open powdog<span class="cta-note">✉ code only once you’re in</span></a>`;

/** The steps to set it up, in order: a picture, a title and a line or two each. */
const STEPS = [
  { pic: logo(20), title: 'Sign in', lines: ['Tap <b>Open powdog</b>, enter your email, type the code you get.', SIGN_UP_NOTE] },
  {
    pic: icon('addhome'),
    title: 'Add to your home screen',
    lines: ['From the app, once signed in:', 'iPhone, Safari: Share → <b>Add to Home Screen</b>', 'Android, Chrome: ⋮ → <b>Install app</b>'],
  },
  { pic: icon('pin'), title: 'Set your home base', lines: ['On Best: <b>Set home from my location</b>. Saved rounded to about 1 km.'] },
  { pic: icon('bell'), title: 'Notifications', lines: ['More → Notifications → <b>Turn on</b>, then follow the steps with the free ntfy app.'] },
];

const steps = () =>
  `<ol class="setup">${STEPS.map(
    (s, i) => `<li class="card"><span class="num">${i + 1}</span><div><h3>${s.pic}${s.title}</h3>${s.lines.map((l) => `<p>${l}</p>`).join('')}</div></li>`,
  ).join('')}</ol>`;

/** The data sources, as More lists them (`SOURCES`), on one line. */
const sources = () => SOURCES.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>`).join(', ');

/** The whole landing page. */
export function renderLanding(): string {
  return `<!doctype html>
<html lang="en">
${head(CSS + LANDING_CSS)}
<body class="landing">
<main class="land">
<header class="hero intro">${RIDGE}${logo(72)}<h1 class="name">powdog</h1><p>${TAGLINE}</p>${HERO_BUTTONS}</header>
<h2>What it is</h2>
${sampleCard()}
<ul class="card reasons icons what">${WHAT.map(([pic, words]) => `<li>${pic}<span>${words}</span></li>`).join('')}</ul>
<h2>Set it up</h2>
${steps()}
<h2>On a Mac</h2>
<p class="card what">The best pick in the menu bar, with SwiftBar: <a href="${MENU_BAR}">how to set it up ↗</a></p>
<footer class="about">${logo(28)}<span>powdog is free and open source: <a href="${REPO}">GitHub ↗</a></span><span class="muted">Data: ${sources()}</span></footer>
</main>
</body>
</html>
`;
}
