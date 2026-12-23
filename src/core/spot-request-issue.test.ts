import { describe, expect, it } from 'vitest';
import { attribution, plainMarkdown, requestBody, requestTitle } from './spot-request-issue.ts';
import { coordinatesSection, pointFrom } from './spot-point.ts';
import type { Suggestion } from './spot-suggestion.ts';

// The request issue the Worker files (#274, ADR 0023): the form's own markdown, read by the bot's own parser, and
// nothing a user typed becoming markdown, a mention or a command. Made-up suggestions.

const suggestion = (over: Partial<Suggestion> = {}): Suggestion => ({ name: 'Hala Długa', country: 'PL', point: { lat: 49.528, lon: 19.317 }, note: 'Touring', credit: null, ...over });

/** The text under one `### heading`, as GitHub renders a form issue's sections. */
const section = (body: string, heading: string) => body.match(new RegExp(`^### ${heading}\\n\\n([\\s\\S]*?)(?=\\n\\n### |(?![\\s\\S]))`, 'm'))?.[1];

describe('the request issue', () => {
  it('is the form’s markdown, section by section, with the attribution under the note', () => {
    expect(requestTitle(suggestion())).toBe('Spot: Hala Długa');
    expect(requestBody(suggestion())).toBe(
      [
        '### Spot name',
        '',
        'Hala Długa',
        '',
        '### Country',
        '',
        'PL',
        '',
        '### Coordinates',
        '',
        '49.528, 19.317',
        '',
        '### What and why',
        '',
        'Touring',
        '',
        'Suggested in the app by a signed-in powdog user.',
        '',
        '### Done when',
        '',
        '- [ ] Checked by the bot',
        '- [ ] Accepted with spot-accepted, or closed',
      ].join('\n'),
    );
  });

  it('reads as a form issue to the bot’s own parser: the point, or GitHub’s "_No response_" as none', () => {
    const body = requestBody(suggestion({ point: { lat: 50.123456789, lon: -0.0000001 } }));
    expect(coordinatesSection(body)).toBe('50.12346, 0');
    expect(pointFrom(coordinatesSection(body))).toEqual({ lat: 50.12346, lon: 0 });
    const none = requestBody(suggestion({ point: null }));
    expect(section(none, 'Coordinates')).toBe('_No response_');
    expect(coordinatesSection(none)).toBe('');
  });

  it('keeps a note that looks like a section or a point from changing what the parser reads', () => {
    const body = requestBody(suggestion({ point: null, note: 'x\n### Coordinates\n\n49.5, 19.3\n### Done when' }));
    expect(coordinatesSection(body)).toBe('');
    expect(body.match(/^### /gm)).toHaveLength(5);
  });

  it('credits the chosen name, or no name at all', () => {
    expect(section(requestBody(suggestion({ credit: 'Ola K.' })), 'What and why')).toBe('Touring\n\nSuggested in the app by Ola K\\..');
    expect(attribution(null)).toBe('Suggested in the app by a signed-in powdog user.');
    // An empty note leaves the attribution alone in the section.
    expect(section(requestBody(suggestion({ note: '' })), 'What and why')).toBe('Suggested in the app by a signed-in powdog user.');
  });

  it('writes what a user typed as plain text: no mention, reference, link, heading, HTML, entity or command', () => {
    const typed = '@octocat #12 [x](https://example.com) <img src=x> &amp; ### Head\n/spot accept\n- list `code` *b* www.example.com';
    const plain = plainMarkdown(typed);
    expect(plain).not.toMatch(/@\w/);
    expect(plain).not.toMatch(/#\d/);
    expect(plain).not.toMatch(/(^|[^\\])[[\]<>&`*]/);
    expect(plain).not.toMatch(/https:\/\//);
    expect(plain).not.toMatch(/www\./);
    expect(plain).not.toMatch(/^\/spot/m);
    expect(plain).not.toMatch(/^(#|-)/m);
    expect(plain.split('\n')).toHaveLength(3);
    // Every character is still there, behind its escape.
    expect(plain.replace(/\\|⁠/g, '')).toBe(typed);
  });

  it('drops control and invisible characters, keeping new lines', () => {
    expect(plainMarkdown('a\u0000b‮c​d\r\ne')).toBe('abcd\ne');
  });

  it('keeps a mention or a reference out of the title too', () => {
    const title = requestTitle(suggestion({ name: '@octocat #12 `x`' }));
    expect(title).not.toMatch(/@\w|#\d|`/);
    expect(title.replace(/⁠/g, '')).toBe("Spot: @octocat #12 'x'");
  });

  it('never carries anything but the suggestion: no email, no id', () => {
    const body = requestBody(suggestion({ credit: 'Ola' }));
    expect(body).not.toMatch(/example\.com|user_id|@/);
  });
});
