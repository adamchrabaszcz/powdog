import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOGO_SVG, LOGO_SYMBOL } from './logo.ts';

// The phone page's inline logo (#150): the brand file's drawing, as a symbol drawn wherever it shows.

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

describe('the phone page logo', () => {
  it('is the same drawing as docs/brand/logo-colour.svg', () => {
    // As the menu bar's tests read files: base64, the one form the project's Node types allow.
    const base64 = readFileSync(new URL('../../docs/brand/logo-colour.svg', import.meta.url)).toString('base64');
    const brand = new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
    expect(squash(LOGO_SVG)).toBe(squash(brand));
  });

  it('becomes one symbol with a view box and no title, its clip paths kept', () => {
    expect(LOGO_SYMBOL).toMatch(/^<symbol id="logo" viewBox="0 0 100 100">/);
    expect(LOGO_SYMBOL).toMatch(/<\/symbol>$/);
    expect(LOGO_SYMBOL).not.toContain('<title>');
    expect(LOGO_SYMBOL).not.toContain('<svg');
    expect(LOGO_SYMBOL).toContain('clip-path="url(#t0h)"');
  });
});
