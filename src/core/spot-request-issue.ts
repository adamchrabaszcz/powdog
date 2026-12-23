// The "Spot request" issue the Worker files for a suggestion from the app (#274, ADR 0023): its title, and its
// body in the issue form's own markdown, as GitHub writes a form issue, so spot-check.yml reads it as one filed
// from the form (`coordinatesSection`, ADR 0021). Plain text only: what the user typed can't become a mention, a
// link, a heading, HTML or a `/spot` command. Never the user's email or id. No I/O.

import type { Suggestion } from './spot-suggestion.ts';

/** The issue form's label, which starts the spot-check bot (`.github/ISSUE_TEMPLATE/spot.yml`). */
export const SPOT_REQUEST_LABEL = 'spot-request';

/** What GitHub writes under a form's heading left empty. */
const NO_RESPONSE = '_No response_';

/** U+2060 WORD JOINER: invisible, it keeps `@name` and `#12` from being read as a mention or a reference. */
const JOIN = '⁠';

/**
 * Markdown's punctuation, each shown as itself behind a backslash: no emphasis, link, image, heading, list, quote,
 * table, HTML, entity, autolink (`:` and `.`), math or code; a `/` too, so no line starts with `/spot`.
 */
const MARKDOWN = /[\\`*_{}[\]()<>#+\-.!|~:@&/=^$]/g;

/** No control characters but the new line: nothing hidden in the text. */
const CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f​-‏‪-‮⁠-⁤﻿]/g;

/** Someone's text as plain markdown text: every markdown character escaped, `@` and `#` joined to nothing. */
export function plainMarkdown(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL, '')
    .replace(MARKDOWN, (c) => (c === '@' || c === '#' ? `\\${c}${JOIN}` : `\\${c}`));
}

/** The title is plain text, but GitHub links `@`, `#12` and renders code there: joined and quoted out. */
const plainTitle = (text: string) => text.replace(CONTROL, '').replace(/[@#]/g, (c) => `${c}${JOIN}`).replace(/`/g, "'");

/** A coordinate as "lat, lon" writes it: at most 5 decimals (about 1 m), never an exponent in the range. */
const coordinate = (x: number) => String(Math.round(x * 1e5) / 1e5);

/** The line under the note: the chosen name, or no name at all. */
export const attribution = (credit: string | null) =>
  credit ? `Suggested in the app by ${plainMarkdown(credit)}.` : 'Suggested in the app by a signed-in powdog user.';

export const requestTitle = (s: Suggestion) => `Spot: ${plainTitle(s.name)}`;

/** The body, section by section as the form writes it, the attribution under the note in "What and why". */
export function requestBody(s: Suggestion): string {
  const note = plainMarkdown(s.note);
  const sections: [string, string][] = [
    ['Spot name', plainMarkdown(s.name)],
    ['Country', s.country],
    ['Coordinates', s.point ? `${coordinate(s.point.lat)}, ${coordinate(s.point.lon)}` : NO_RESPONSE],
    ['What and why', note ? `${note}\n\n${attribution(s.credit)}` : attribution(s.credit)],
    ['Done when', '- [ ] Checked by the bot\n- [ ] Accepted with spot-accepted, or closed'],
  ];
  return sections.map(([heading, text]) => `### ${heading}\n\n${text}`).join('\n\n');
}
