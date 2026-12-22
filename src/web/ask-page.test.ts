import { describe, expect, it } from 'vitest';
import { ASK_QUERY, ASK_STORED, TURNSTILE_SCRIPT, renderAskPage } from './ask-page.ts';

// The ask page at /ask (#270, ADR 0020): fixed words, the form and Turnstile's widget, read back as text.

describe('renderAskPage', () => {
  const open = renderAskPage({ open: true, siteKey: 'site-key-<x>' });

  it('is a whole page with the logo, what happens, the form posting to itself and Turnstile’s widget', () => {
    expect(open).toMatch(/^<!doctype html>/);
    expect(open).toContain('<img class="logo" src="/brand/logo-colour.svg"');
    expect(open).toContain('The admin is told. Once you’re accepted, <b>Open powdog</b> sends you a code.');
    expect(open).toContain('<form class="card askform" method="post" action="/ask">');
    expect(open).toContain('<input id="email" type="email" name="email" required maxlength="254" autocomplete="email" inputmode="email">');
    expect(open).toContain('<div class="cf-turnstile" data-sitekey="site-key-&lt;x&gt;"></div><button type="submit">Send</button>');
    expect(open).toContain(`<p class="muted note">${ASK_STORED}</p>`);
    expect(ASK_STORED).toBe('We keep your email and when you asked until the admin decides; then the request is deleted.');
    // One script, Turnstile's, by its address; no inline script or handler.
    expect([...open.matchAll(/<script[^>]*>/g)].map((m) => m[0])).toEqual([`<script src="${TURNSTILE_SCRIPT}" async defer>`]);
    expect(TURNSTILE_SCRIPT).toBe('https://challenges.cloudflare.com/turnstile/v0/api.js');
    expect(open).not.toMatch(/ on[a-z]+=/);
  });

  it('says thanks instead of the form, with no script', () => {
    const page = renderAskPage({ open: true, siteKey: 'k', outcome: 'thanks' });
    expect(page).toContain('Thanks: your request is with the admin.');
    expect(page).not.toContain('<form');
    expect(page).not.toContain('<script');
  });

  it('shows a failed answer’s line above the form, to send again', () => {
    const lines = {
      'bad-email': 'That doesn’t look like an email: check it and send again.',
      'not-human': 'We couldn’t tell you’re not a bot: try again.',
      busy: 'Too many requests just now: try again later.',
    } as const;
    for (const [outcome, words] of Object.entries(lines)) {
      const page = renderAskPage({ open: true, siteKey: 'k', outcome: outcome as keyof typeof lines });
      expect(page).toContain(words);
      expect(page.indexOf(words)).toBeLessThan(page.indexOf('<form'));
    }
  });

  it('says asking isn’t open yet, with no form and no script, when the Worker isn’t set up', () => {
    const closed = renderAskPage({ open: false });
    expect(closed).toContain('Asking for access isn’t open yet.');
    expect(closed).not.toContain('<form');
    expect(closed).not.toContain('<script');
  });

  it('answers by fixed query values only', () => {
    expect(ASK_QUERY).toEqual({ thanks: 'sent', 'bad-email': 'bad-email', 'not-human': 'not-human', busy: 'busy' });
  });
});
