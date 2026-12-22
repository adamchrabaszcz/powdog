// The ask page at /ask (#270, ADR 0020): public, outside Access, someone asks for access with their email. A
// plain form posted to the Worker, guarded by Turnstile's widget, its one outside script; the answer comes back
// as a fixed line chosen by the Worker, never a value from the address. Plain TypeScript, no I/O.

import { type AskOutcome, MAX_EMAIL_LENGTH } from '../core/access-request.ts';
import { esc, head, logo } from './html.ts';
import { ASK_CSS, CSS } from './style.ts';
import { icon } from './visuals.ts';

/** Where the page is, and where its form posts. */
export const ASK_PATH = '/ask';

/** Turnstile's widget script, the page's only script (the CSP lets in its host only). */
export const TURNSTILE_SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js';

/** Each answer's fixed query value (`/ask?sent`): the Worker redirects to it, and reads back only these. */
export const ASK_QUERY: Record<AskOutcome, string> = { thanks: 'sent', 'bad-email': 'bad-email', 'not-human': 'not-human', busy: 'busy' };

/** What happens, said once on the page. */
const WHAT_HAPPENS = 'The admin is told. Once you’re accepted, <b>Open powdog</b> sends you a code.';

/** What's kept, said under the form. */
export const ASK_STORED = 'We keep your email and when you asked until the admin decides; then the request is deleted.';

/** Each answer's line; thanks replaces the form. */
const LINES: Record<AskOutcome | 'closed', string> = {
  thanks: 'Thanks: your request is with the admin.',
  'bad-email': 'That doesn’t look like an email: check it and send again.',
  'not-human': 'We couldn’t tell you’re not a bot: try again.',
  busy: 'Too many requests just now: try again later.',
  closed: 'Asking for access isn’t open yet.',
};

/** The page's state: closed without its config, else open with the widget's site key and maybe an answer. */
export type AskPageState = { open: false } | { open: true; siteKey: string; outcome?: AskOutcome | undefined };

/** An answer's line: thanks with the bell (the admin is told), the others plain. */
const line = (kind: AskOutcome | 'closed') =>
  kind === 'thanks'
    ? `<p class="card outcome" role="status">${icon('bell', 24)}<span>${LINES.thanks}</span></p>`
    : `<p class="card outcome" role="status"><span>${LINES[kind]}</span></p>`;

/** The form: the email, Turnstile's widget, Send; what's kept under it. */
const form = (siteKey: string) =>
  `<form class="card askform" method="post" action="${ASK_PATH}">` +
  `<label for="email">Your email</label><input id="email" type="email" name="email" required maxlength="${MAX_EMAIL_LENGTH}" autocomplete="email" inputmode="email">` +
  `<div class="cf-turnstile" data-sitekey="${esc(siteKey)}"></div><button type="submit">Send</button>` +
  `<p class="muted note">${ASK_STORED}</p></form>`;

/** The whole ask page. */
export function renderAskPage(state: AskPageState): string {
  const outcome = state.open ? state.outcome : undefined;
  let body: string;
  if (!state.open) body = line('closed');
  else if (outcome === 'thanks') body = line('thanks');
  else body = `${outcome ? line(outcome) : ''}${form(state.siteKey)}`;
  const script = state.open && outcome !== 'thanks' ? `<script src="${TURNSTILE_SCRIPT}" async defer></script>\n` : '';
  return `<!doctype html>
<html lang="en">
${head(CSS + ASK_CSS)}
<body>
<main class="ask">
<a class="back" href="/">‹ powdog</a>
<header class="askhead">${logo(56)}<h1>Ask for access</h1><p class="muted">${WHAT_HAPPENS}</p></header>
${body}
</main>
${script}</body>
</html>
`;
}
