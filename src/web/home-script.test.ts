import { describe, expect, it } from 'vitest';
import { HOME_SCRIPT, HOME_SCRIPT_HASH } from './home-script.ts';

// The phone page's one script (#170, ADR 0015): pinned by its hash, so it can't change without it.

describe('the home script', () => {
  it('is pinned by the hash of its exact text', async () => {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(HOME_SCRIPT)));
    expect(HOME_SCRIPT_HASH).toBe(`'sha256-${btoa(String.fromCharCode(...digest))}'`);
  });

  it('only asks for the location and sends it, rounded, to the home route: nothing logged, no handler in the markup', () => {
    expect(HOME_SCRIPT).toContain('Math.round(x * 100) / 100');
    expect(HOME_SCRIPT).toContain('fetch("/api/me/home", {');
    expect(HOME_SCRIPT).toContain('"content-type": "application/json"');
    expect(HOME_SCRIPT).toContain('credentials: "same-origin"');
    // Only a refusal says "not allowed"; a timeout or no position says it couldn't find you.
    expect(HOME_SCRIPT).toContain('"Location not allowed: nothing saved."');
    expect(HOME_SCRIPT).toContain('"Couldn\'t find your location: nothing saved."');
    expect(HOME_SCRIPT).toContain('error.code === 1 ? NOT_ALLOWED : NO_FIX');
    expect(HOME_SCRIPT).not.toContain('console');
    expect(HOME_SCRIPT).not.toContain('innerHTML');
    // It can't end its own tag early.
    expect(HOME_SCRIPT).not.toContain('</');
  });
});
