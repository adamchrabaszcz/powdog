// The admin's requests page at /app/requests (#270, ADR 0020): the seats taken and the requests waiting, each
// with Accept and Turn down, and the open problems on tours loops, each with Done (#365, ADR 0026), sent by the home
// script. A page of its own in the app's look, built by the Worker for the admin only. Plain TypeScript, no I/O.

import { type AccessRequest, SEATS } from '../core/access-request.ts';
import { DANGEROUS, type ListedReport, problemLabel } from '../core/loop-marks.ts';
import { HOME_SCRIPT, PAGE_STATUS, reportDoneButton, requestButton } from './home-script.ts';
import { ZONE, esc, head } from './html.ts';
import { ASK_CSS, CSS } from './style.ts';

/** Where the page is. */
export const REQUESTS_PATH = '/app/requests';

/** When it asked, in Warsaw's time as the rest of the app: "Mon 21 Dec, 18:05". */
const WHEN = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: ZONE });

const row = (r: AccessRequest) =>
  `<div class="row request" data-request-row><span><b>${esc(r.email)}</b><span class="muted">${esc(WHEN.format(new Date(r.createdAt)))}</span></span>` +
  `<span class="acts">${requestButton(r.id, 'accept', 'Accept')}${requestButton(r.id, 'decline', 'Turn down')}</span></div>`;

/** A problem: where (spot, mode, loop, "loop gone" when the live build no longer has it), the reason as a chip, the note, when. */
const report = (r: ListedReport) =>
  `<div class="row request" data-report-row><span><b>${esc(r.spotName)} · ${esc(r.loop)}</b>` +
  `<span class="muted">${esc(r.mode)}${r.gone ? ' · <span class="gone">loop gone</span>' : ''} · ${esc(WHEN.format(new Date(r.createdAt)))}</span>` +
  `<span><span class="tmchip${r.reason === DANGEROUS ? ' danger' : ''}">${r.reason === DANGEROUS ? '⚠' : '⚑'} ${esc(problemLabel(r.reason))}</span></span>` +
  `${r.note ? `<span class="note">${esc(r.note)}</span>` : ''}</span><span class="acts">${reportDoneButton(r.id)}</span></div>`;

/**
 * The page: the way back to More, the seats taken of the free plan's (a count, nothing blocked), the requests oldest
 * first, then the open problems on loops oldest first.
 */
export function renderRequestsPage(requests: readonly AccessRequest[], users: number, reports: readonly ListedReport[] = []): string {
  const list = requests.length ? `<div class="card list">${requests.map(row).join('')}</div>` : '<p class="card">No requests waiting.</p>';
  const problems = reports.length ? `<div class="card list">${reports.map(report).join('')}</div>` : '<p class="card">No problems open.</p>';
  return `<!doctype html>
<html lang="en">
${head(CSS + ASK_CSS)}
<body>
<main class="ask">
<a class="back" href="/app#more">‹ More</a>
<header><h1>Access requests</h1><p class="muted">${users} of ${SEATS} seats</p></header>
${list}
<h2>Loop problems</h2>
${problems}
${PAGE_STATUS}
</main>
<script>${HOME_SCRIPT}</script>
</body>
</html>
`;
}
