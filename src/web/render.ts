// The phone page (#150, ADR 0002): one user's view of the latest run as one HTML page, built by the Worker.
// Plain TypeScript, no I/O; no framework, no build step. One small script, pinned by its hash, saves the
// home base from the phone's location, sends the notification steps and hides the welcome card
// (home-script.ts, ADR 0015); the page reads fully without it.
//
// Screens side by side, swiped left and right (CSS scroll snap), in a fixed order: the menu bar's, so a
// screen is always the same number of swipes away. One frame around them, as in an app (#162): the top
// bar with the tabs and the bottom bar with the dots stay, only the content slides and scrolls, and the
// markers follow the finger through scroll-driven animations, with no script. Best, Your spots (#268), Snow, a
// screen per mode, More; each screen in its own file, the look in style.ts (#166).

import { MODE_NAME, localDate, timeLabel } from '../core/labels.ts';
import { bestPick } from '../core/precedence.ts';
import { MODES, type Mode } from '../core/scoring/index.ts';
import type { DayPicks, LatestView } from '../core/serve.ts';
import type { Settings } from '../core/settings.ts';
import { WORTH_GOING_FROM, bestScreen } from './best-screen.ts';
import { favScreen } from './fav-screen.ts';
import { HOME_SCRIPT, PAGE_STATUS } from './home-script.ts';
import { BRAND, type Screen, ZONE, esc, head, logo } from './html.ts';
import { modeScreen } from './mode-screen.ts';
import { type NotificationsView, type SpotLink, moreScreen } from './more-screen.ts';
import { snowScreen } from './snow-screen.ts';
import type { SuggestView } from './suggest-spot.ts';
import { CSS, motionCss } from './style.ts';
import { STRIPES, icon } from './visuals.ts';

export { BRAND };

/**
 * The screens in swipe order (#268): Your spots and More as icons, named for screen readers; a mode's tab its one
 * name, short, so eight tabs fit a phone.
 */
const SCREENS: Screen[] = [
  { id: 'best', label: 'Best' },
  { id: 'fav', label: 'Your spots', icon: icon('star', 18) },
  { id: 'snow', label: 'Snow' },
  ...MODES.map((m) => ({ id: m, label: MODE_NAME[m] })),
  { id: 'more', label: 'More', icon: icon('more', 18) },
];

/** The small logo and name. Two copies on top of each other: one shows as you swipe away from Best, one as Best's big header scrolls up. */
const brand = (copy: 'swipe' | 'fold') =>
  `<span class="brand ${copy}"${copy === 'fold' ? ' aria-hidden="true"' : ''}>${logo(30)}<span class="name">powdog</span></span>`;

/**
 * The fixed top bar (#162): the small brand and one tab per screen, its underline following the swipe.
 * The tabs jump straight to a screen; the best pick's mode has a dot (#155), "best" for screen readers.
 */
function topBar(winner: Mode | null): string {
  const links = SCREENS.map((s, i) => {
    const label = s.icon ? `${s.icon}<span class="sr">${s.label}</span>` : s.label;
    const cls = `t${i}${s.icon ? ' icontab' : ''}`;
    return s.id === winner ? `<a href="#${s.id}" class="${cls} win">${label}<span class="sr"> (best)</span></a>` : `<a href="#${s.id}" class="${cls}">${label}</a>`;
  }).join('');
  return `<header class="top"><div class="brands">${brand('swipe')}${brand('fold')}</div><nav class="tabs" aria-label="Screens">${links}<span class="line" aria-hidden="true"></span></nav></header>`;
}

/** The fixed bottom bar: the run status and the dots, their pill following the swipe. */
function bottomBar(v: LatestView): string {
  const run = `Run ${esc(timeLabel(Date.parse(v.runAt), ZONE))} · ${v.ageHours} h ago`;
  const spans = SCREENS.map(() => '<span></span>').join('');
  return `<footer class="bottom"><p class="run">${run}</p><div class="dots" aria-hidden="true">${spans}<i class="pill"></i></div></footer>`;
}

/**
 * The whole page for one user's view. Days before today (Warsaw) are left out, as in the menu bar, so the
 * best pick is never yesterday's. Their notifications (#172) and settings (#224) come apart from the view,
 * so they stay on this page and out of `/api/latest.json`; so does the catalogue's list of spots More links (#230),
 * for the admin only, how many access requests wait (#270), and whether suggesting is open with the user's own
 * suggestions (#274).
 */
export function renderPage(
  v: LatestView,
  now: number,
  notifications: NotificationsView = { state: 'off' },
  settings: Settings = {},
  spots: readonly SpotLink[] = [],
  waitingRequests?: number,
  suggest?: SuggestView,
): string {
  const today = localDate(now, ZONE);
  const days = Object.fromEntries(MODES.filter((m) => v.modes[m] !== undefined).map((m) => [m, v.modes[m].filter((d) => d.date >= today)])) as Partial<
    Record<Mode, DayPicks[]>
  >;
  const best = v.outOfDate ? null : bestPick(days, WORTH_GOING_FROM);
  // The user's favourites (#268), from the view: which stars are filled.
  const favourites = new Set((v.favourites ?? []).map((f) => f.spotId));
  return `<!doctype html>
<html lang="en">
${head(CSS + motionCss(SCREENS))}
<body class="app">
${STRIPES}
${topBar(best?.mode ?? null)}
<div class="screens">
${bestScreen(v, best, days, today, notifications, settings)}
${favScreen(v, today)}
${snowScreen(v, today)}
${MODES.map((m) => modeScreen(m, days[m] ?? [], best, v, favourites)).join('\n')}
${moreScreen(v, notifications, spots, favourites, waitingRequests, suggest)}
</div>
${PAGE_STATUS}
${bottomBar(v)}
<script>${HOME_SCRIPT}</script>
</body>
</html>
`;
}

/** The page when no run is stored yet: the frame's look, one line, no script. */
export function renderNoRun(): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>powdog</title><style>${CSS}</style></head><body><main><p class="card">No run stored yet: the first collector run fills this page.</p></main></body></html>
`;
}
