// The phone page's last screen (#150): the home base (#170), notifications (#172), any spot to check (#230), suggesting a spot and
// your suggestions (#274), data problems, model coverage, the data sources (#252), what's stored about you, a link to how it works
// and Sign out (#224); for the admin, the access requests (#270). Plain TypeScript, no I/O.

import { coverageLines } from '../core/coverage.ts';
import { LIFTRADAR_CREDIT, LIFTRADAR_URL } from '../core/lift-status.ts';
import type { LatestView } from '../core/serve.ts';
import type { Spot } from '../core/spots.ts';
import { COPERNICUS_CREDIT } from '../core/tours/tours-file.ts';
import { copyable, homeButton, notifyButton, starButton } from './home-script.ts';
import { ZONE, esc, logo, where } from './html.ts';
import { NO_SUGGEST, type SuggestView, suggestSpot, yourSuggestions } from './suggest-spot.ts';

/** Where "How it works" leads. */
const HOW_IT_WORKS = 'https://github.com/adamchrabaszcz/powdog/blob/main/docs/app.md';

/**
 * The user's notifications (#172), passed to the page apart from the view, so the topic never reaches
 * `/api/latest.json`: off, connecting (a topic waiting for "I got it") or on.
 */
export type NotificationsView = { state: 'off' } | { state: 'connecting' | 'on'; topic: string };

const APP_STORE = 'https://apps.apple.com/app/ntfy/id1625396347';
const GOOGLE_PLAY = 'https://play.google.com/store/apps/details?id=io.heckel.ntfy';

/**
 * Connecting the ntfy app: Android subscribes from a link, an iPhone by pasting the topic (iOS's ntfy
 * doesn't open ntfy:// links). The topic is escaped though the Worker makes it: the owner's was typed in.
 */
const steps = (topic: string, last = '') =>
  `<ol class="steps"><li>Install ntfy: <a href="${APP_STORE}">App Store</a> · <a href="${GOOGLE_PLAY}">Google Play</a></li>` +
  `<li>Android: <a href="ntfy://ntfy.sh/${esc(encodeURIComponent(topic))}?display=powdog">Subscribe in ntfy</a>. iPhone: ${copyable(esc(topic))} then in ntfy tap +, paste, Subscribe</li>` +
  `<li>Allow notifications when the app asks</li>${last}</ol>`;

/** Off: a button to turn them on; connecting: the steps, open; on: the test and off buttons, the steps for another phone. */
function notifications(n: NotificationsView): string {
  const head = `<div class="row notify"><span>Notifications: ${n.state}</span>`;
  if (n.state === 'off') return `<div class="card list">${head}${notifyButton('start', 'Turn on')}</div></div>`;
  if (n.state === 'connecting') {
    const buttons = `<li><span class="acts">${notifyButton('test', 'Send test message')}${notifyButton('confirm', 'I got it')}${notifyButton('off', 'Cancel')}</span></li>`;
    return `<div class="card list">${head}</div><div class="row">${steps(n.topic, buttons)}</div></div>`;
  }
  return (
    `<div class="card list">${head}<span class="acts">${notifyButton('test', 'Send test message')}${notifyButton('off', 'Turn off')}</span></div>` +
    `<details class="row"><summary>Connect another phone</summary>${steps(n.topic)}</details></div>`
  );
}

/** A list that opens in place; a plain line when there's nothing in it. */
function openable(title: string, items: string[], empty: string): string {
  if (!items.length) return `<p class="row">${empty}</p>`;
  return `<details class="row"><summary>${title} <span class="muted">${items.length}</span></summary><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></details>`;
}

/** Whether a home base is set, never where (ADR 0015), and the button to set it from the phone's location (#170). */
const home = (v: LatestView) =>
  `<div class="card list"><div class="row home"><span>Home base: ${v.homeBase ? 'set' : 'not set'}</span>${homeButton('Update from my location')}</div></div>`;

/** Everything kept per user (#224): users' columns in D1 and their keys in KV. A new one goes on this list. */
const STORED = [
  'Your email, from sign-in, and when you first signed in',
  'Your home base, rounded to about 1 km (never shown)',
  'Your notification topic, while notifications are on or connecting',
  'Which alerts you were already sent, so none repeats',
  'Whether you hid the welcome card',
  'Your favourite spots',
  'Until you’re let in: your email and when you asked, deleted once accepted or turned down',
  'The spots you suggested: each one’s name, its request’s number and when you sent it (never the name you credit)',
  'The tours loops you marked ridden or reported: the loop and its line, when, the month you rode it, a problem’s reason and note (others see only counts; the admin sees problems without your name), and how many marks you set each day',
];

/**
 * Where the data comes from, each credited with a link and its licence (#252 review): the README's "Data sources"
 * says the same. A new source goes on this list.
 */
export const SOURCES: { name: string; url: string; what: string }[] = [
  { name: 'Open-Meteo', url: 'https://open-meteo.com', what: 'forecasts, CC BY 4.0' },
  { name: 'EAWS (avalanche.report)', url: 'https://avalanche.report', what: 'avalanche bulletins' },
  { name: 'OGIMET', url: 'https://www.ogimet.com', what: 'WMO SYNOP snow reports' },
  { name: 'ČHMÚ', url: 'https://opendata.chmi.cz', what: 'snow depth, CC BY 4.0' },
  { name: 'GeoSphere Austria', url: 'https://data.hub.geosphere.at', what: 'snow depth, CC BY 4.0' },
  { name: LIFTRADAR_CREDIT, url: LIFTRADAR_URL, what: 'lifts and routes open, CC BY 4.0, from the resorts and Intermaps' },
  { name: 'OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright', what: 'lift heights through OpenSkiData, and the lifts, pistes, trails and parks the tours maps are modelled from, ODbL' },
  // The credit's own words after "Copernicus GLO-30 heights: ", the one text for the maps' files and this list
  { name: 'Copernicus GLO-30', url: 'https://spacedata.copernicus.eu/collections/copernicus-digital-elevation-model', what: `the terrain the tours are modelled from (not ridden tracks): ${COPERNICUS_CREDIT.replace(/^[^:]*: /, '')}` },
];

const sources = () =>
  `<details class="row"><summary>Data sources</summary><ul>${SOURCES.map(
    (s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a> <span class="muted">${esc(s.what)}</span></li>`,
  ).join('')}</ul></details>`;

const stored = () =>
  `<details class="row"><summary>What’s stored about you</summary><ul>${STORED.map((s) => `<li>${s}</li>`).join('')}</ul>` +
  '<p class="muted note">We never log your email, home base or topic. A failed alert logs only your account id. Cloudflare keeps its own sign-in and request logs.</p></details>';

/**
 * A catalogue spot as More lists it (#230): passed to the page apart from the view, from `config/spots.json`,
 * so the list never reaches `/api/latest.json`.
 */
export type SpotLink = Pick<Spot, 'id' | 'name' | 'range'>;

/**
 * "Check a spot" (#230): every catalogue spot, grouped by range under a small heading (the ranges as the
 * catalogue first names them, the spots in its order), each a link to its page with its star beside it, never in
 * it (#268), filled when it's one of the user's `favourites`. None without a list.
 */
function checkSpot(spots: readonly SpotLink[], favourites: ReadonlySet<string>): string {
  if (!spots.length) return '';
  const ranges = [...new Set(spots.map((s) => s.range))];
  const groups = ranges.map((r) => {
    const links = spots
      .filter((s) => s.range === r)
      .map((s) => `<li class="starred"><a href="/app/spot/${esc(encodeURIComponent(s.id))}">${esc(s.name)}</a>${starButton(s.id, favourites.has(s.id), s.name)}</li>`);
    return `<h3>${esc(r)}</h3><ul>${links.join('')}</ul>`;
  });
  return `<details class="row"><summary>Check a spot <span class="chev" aria-hidden="true">›</span></summary><div class="spots">${groups.join('')}</div></details>`;
}

/** Cloudflare Access's own sign-out: it ends the session for this app. */
const SIGN_OUT = '/cdn-cgi/access/logout';

/** The admin's way to the requests (#270), with how many wait; none for anyone else (`waiting` undefined). */
const requests = (waiting: number | undefined) =>
  waiting === undefined ? '' : `<div class="card list"><a class="row" href="/app/requests">Access requests (${waiting})</a></div>`;

/**
 * More. `waitingRequests` is given for the admin only (#270), and suggesting with the user's own requests (#274),
 * apart from the view, so neither reaches `/api/latest.json`.
 */
export function moreScreen(
  v: LatestView,
  n: NotificationsView,
  spots: readonly SpotLink[] = [],
  favourites: ReadonlySet<string> = new Set(),
  waitingRequests?: number,
  suggest: SuggestView = NO_SUGGEST,
): string {
  const coverage = coverageLines(v.coverage ?? [], v.spotNames, ZONE);
  return `<section class="screen" id="more" aria-label="More"><div class="content">
${where('More')}${home(v)}${notifications(n)}${requests(waitingRequests)}<div class="card list">${checkSpot(spots, favourites)}${suggestSpot(suggest)}${yourSuggestions(suggest.mine)}${openable('Data problems', v.problems.slice(0, 40), 'No data problems')}${openable('Model coverage', coverage, 'Every model covers every spot')}${sources()}${stored()}</div>
<p class="about">${logo(28)}<span>powdog · <a href="${HOW_IT_WORKS}">How it works</a> · <a href="${SIGN_OUT}">Sign out</a></span></p>
</div></section>`;
}
