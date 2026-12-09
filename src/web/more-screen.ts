// The phone page's last screen (#150): the home base (#170), notifications (#172), data problems, model
// coverage, a link to how it works. Plain TypeScript, no I/O.

import { coverageLines } from '../core/coverage.ts';
import type { LatestView } from '../core/serve.ts';
import { copyable, homeButton, notifyButton } from './home-script.ts';
import { ZONE, esc, logo, where } from './html.ts';

/** Where "How it works" leads. */
const README = 'https://github.com/adamchrabaszcz/powdog#readme';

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

export function moreScreen(v: LatestView, n: NotificationsView): string {
  const coverage = coverageLines(v.coverage ?? [], v.spotNames, ZONE);
  return `<section class="screen" id="more" aria-label="More"><div class="content">
${where('More')}${home(v)}${notifications(n)}<div class="card list">${openable('Data problems', v.problems.slice(0, 40), 'No data problems')}${openable('Model coverage', coverage, 'Every model covers every spot')}</div>
<p class="about">${logo(28)}<span>powdog · <a href="${README}">How it works</a></span></p>
</div></section>`;
}
