// More's "Suggest a spot" and "Your suggestions" (#274, ADR 0023): the form the home script runs (search, pick a
// place or say none fits, a note, an optional credit, Send) and the links to the user's filed requests. Plain
// TypeScript, no I/O; the markup the script relies on is here, in one place.

import { SUGGESTION_MAX } from '../core/spot-suggestion.ts';
import { COUNTRIES } from '../core/spots.ts';
import { ZONE, esc } from './html.ts';
import { icon } from './visuals.ts';

/** A request the user filed, as More links it: to its issue (the status lives there), null without the repository. */
export interface SuggestionLink {
  issue: number;
  name: string;
  /** ISO UTC. */
  createdAt: string;
  url: string | null;
}

/** Suggesting, given to the page apart from the view: whether it's open, and the user's own requests, newest first. */
export interface SuggestView {
  open: boolean;
  mine: SuggestionLink[];
}

export const NO_SUGGEST: SuggestView = { open: false, mine: [] };

/** The line under the note and the one under the credit's name: what's public. */
export const PUBLIC_NOTE = 'Public on GitHub: no names, emails or homes.';
export const CREDIT_NOTE = 'Shown publicly on GitHub, and stays in the issue’s history.';

const countries = COUNTRIES.map((c) => `<option>${c}</option>`).join('');

/**
 * The form: a name and a country with Search; the places the script lists (`data-suggest-matches`, each a choice,
 * then "None fits", which shows a map link field and Use my location); the note with what's public; "Credit me on
 * the request", off, which shows (CSS only) a name field with its warning; Send and one status line.
 */
const form = () =>
  '<div class="suggest" data-suggest>' +
  `<p class="field"><input data-suggest-name maxlength="${SUGGESTION_MAX.name}" autocomplete="off" placeholder="Spot name" aria-label="Spot name"><select data-suggest-country aria-label="Country">${countries}</select><button type="button" data-suggest-search>Search</button></p>` +
  '<div class="suggest" data-suggest-pick hidden>' +
  '<ul class="matches" data-suggest-matches></ul>' +
  `<p class="field" data-suggest-none hidden><input data-suggest-point autocomplete="off" placeholder="Map link or lat, lon" aria-label="Map link or lat, lon"><button type="button" data-suggest-here>${icon('pin', 16)}Use my location</button></p>` +
  `<textarea data-suggest-note maxlength="${SUGGESTION_MAX.note}" rows="3" placeholder="Lift or touring, and why" aria-label="What and why"></textarea>` +
  `<p class="muted note">${PUBLIC_NOTE}</p>` +
  '<label><input type="checkbox" data-suggest-credit> Credit me on the request</label>' +
  `<p class="credit-name"><input data-suggest-credit-name maxlength="${SUGGESTION_MAX.credit}" autocomplete="off" placeholder="Name" aria-label="Name to credit"><span class="muted note">${CREDIT_NOTE}</span></p>` +
  '<p><button type="button" data-suggest-send>Send</button></p>' +
  '</div>' +
  '<p class="muted" data-suggest-status role="status" aria-live="polite"></p>' +
  '</div>';

/** "Suggest a spot", opening in place like its neighbours; while closed, one line saying so. */
export const suggestSpot = (s: SuggestView) =>
  s.open
    ? `<details class="row"><summary>Suggest a spot <span class="chev" aria-hidden="true">›</span></summary>${form()}</details>`
    : '<p class="row">Suggesting a spot isn’t open yet.</p>';

/** When it was sent, Warsaw's day: "23 Dec". */
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: ZONE });

/** "Your suggestions": each name a link to its request, with its day; none without any. */
export function yourSuggestions(mine: readonly SuggestionLink[]): string {
  if (!mine.length) return '';
  const items = mine.map((s) => {
    const name = s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>` : esc(s.name);
    return `<li>${name} <span class="muted">#${s.issue} · ${esc(DAY.format(new Date(s.createdAt)))}</span></li>`;
  });
  return `<details class="row"><summary>Your suggestions <span class="muted">${mine.length}</span></summary><ul>${items.join('')}</ul></details>`;
}
