import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BRAND } from './html.ts';
import { TAGLINE, renderLanding } from './landing.ts';
import { SOURCES } from './more-screen.ts';

// The public landing page (#259, ADR 0019): fixed words and a sample card, read back as text.

describe('renderLanding', () => {
  const page = renderLanding();

  it('is one whole page with no script at all, and the app page’s head: the brand files linked, light and dark', () => {
    expect(page).toMatch(/^<!doctype html>/);
    expect(page).not.toContain('<script');
    expect(page).not.toMatch(/ on[a-z]+=/);
    expect(page).toContain('<link rel="manifest" href="/brand/manifest.webmanifest">');
    expect(page).toContain('<link rel="apple-touch-icon" href="/brand/app-icon-180.png">');
    expect(page).toContain('<meta name="color-scheme" content="light dark">');
    expect(page).toContain('@media (prefers-color-scheme:dark)');
  });

  it('opens with the logo, the name and the manifest’s own description', () => {
    const top = page.slice(page.indexOf('<header class="hero intro">'), page.indexOf('</header>'));
    expect(top).toContain('<img class="logo" src="/brand/logo-colour.svg"');
    expect(top).toContain('<h1 class="name">powdog</h1>');
    expect(top).toContain(`<p>${TAGLINE}</p>`);
  });

  it('asks for access first, the big button, and signs in under it, saying the code comes only once you’re in (#422)', () => {
    const top = page.slice(page.indexOf('<header class="hero intro">'), page.indexOf('</header>'));
    expect(top).toMatch(
      /<a class="cta" href="\/ask">Ask for access<\/a><a class="cta cta-in" href="\/app">Open powdog<span class="cta-note">✉ code only once you’re in<\/span><\/a>$/,
    );
    expect(top).not.toContain('New here?');
  });

  it('keeps the tagline the web app manifest’s description, word for word', () => {
    const base64 = readFileSync(new URL(`../../docs${BRAND.manifest}`, import.meta.url)).toString('base64');
    const manifest = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))) as { description: string };
    expect(TAGLINE).toBe(manifest.description);
  });

  it('shows what it is with a sample card drawn by the real card pictures, from made-up data', () => {
    const card = page.slice(page.indexOf('<div class="card day sample"'), page.indexOf('<ul class="card reasons icons what">'));
    expect(card).toContain('<b class="spot">Czarna Góra</b>');
    expect(card).toContain('aria-label="score 82 of 100"'); // the gauge
    expect(card).toContain('aria-label="medium confidence"'); // the dots
    expect(card).toContain('aria-label="avalanche danger 1"'); // the level, first chip
    expect(card).toContain('aria-label="18 cm fresh, light"');
    // The mode's one name (#268) next to its icon; never mistaken for a forecast (#261 review): marked an example in view, no weekday.
    expect(card).toContain('</svg>Lift · Example</span>');
    expect(card).toContain('<p class="muted example">An example day, not a forecast</p>');
    expect(card).not.toMatch(/Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday/);
    for (const words of ['Lift powder, splitboard, dog tours and sunny piste days', 'how sure the forecast is', 'The avalanche bulletin, always shown', 'Free, from open forecasts and data'])
      expect(page).toContain(words);
  });

  it('has the four steps in order: sign in, home screen, home base, notifications', () => {
    const titles = [...page.matchAll(/<li class="card"><span class="num">(\d)<\/span><div><h3>(?:<svg[^]*?<\/svg>|<img[^>]*>)([^<]+)<\/h3>/g)].map((m) => `${m[1]} ${m[2]}`);
    expect(titles).toEqual(['1 Sign in', '2 Add to your home screen', '3 Set your home base', '4 Notifications']);
    expect(page).toContain('enter your email, type the code you get');
    // Only accepted people sign in (#270, ADR 0020): the step links the ask page.
    expect(page).toContain('<p><a href="/ask">Ask for access →</a></p>');
    expect(page).not.toContain('For now by invitation.');
    expect(page).toContain('iPhone, Safari: Share → <b>Add to Home Screen</b>');
    expect(page).toContain('Android, Chrome: ⋮ → <b>Install app</b>');
    expect(page).toContain('<b>Set home from my location</b>. Saved rounded to about 1 km.');
    expect(page).toContain('More → Notifications → <b>Turn on</b>, then follow the steps with the free ntfy app.');
  });

  it('ends with the Mac’s menu bar, the repository and every data source More lists', () => {
    const mac = page.indexOf('<h2>On a Mac</h2>');
    expect(mac).toBeGreaterThan(page.indexOf('<ol class="setup">'));
    expect(page).toContain('<a href="https://github.com/adamchrabaszcz/powdog/blob/main/docs/menubar.md">');
    const footer = page.slice(page.indexOf('<footer class="about">'));
    expect(footer).toContain('<a href="https://github.com/adamchrabaszcz/powdog">GitHub ↗</a>');
    for (const s of SOURCES) expect(footer).toContain(`>${s.name.replace(/&/g, '&amp;')}</a>`);
  });
});
