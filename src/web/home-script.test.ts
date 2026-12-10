import { describe, expect, it } from 'vitest';
import { HOME_SCRIPT, HOME_SCRIPT_HASH, hideWelcomeButton } from './home-script.ts';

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

  it('sends a notification button’s step as JSON to its route, and copies the topic from the code beside the Copy button (#172)', () => {
    expect(HOME_SCRIPT).toContain('document.querySelectorAll("button[data-notify]")');
    expect(HOME_SCRIPT).toContain('fetch("/api/me/notifications", {');
    expect(HOME_SCRIPT).toContain('body: JSON.stringify({ step: step }),');
    // A test answers in its line from testSent; every other step reloads the page in its new state.
    expect(HOME_SCRIPT).toContain('if (step !== "test") return location.reload();');
    expect(HOME_SCRIPT).toContain('answer.testSent ? TEST_SENT : TEST_NOT_SENT');
    expect(HOME_SCRIPT).toContain('"Test message sent."');
    expect(HOME_SCRIPT).toContain('"Couldn\'t send the test message: try again."');
    expect(HOME_SCRIPT).toContain('document.querySelectorAll("button[data-copy]")');
    expect(HOME_SCRIPT).toContain('navigator.clipboard.writeText(code.textContent)');
    expect(HOME_SCRIPT).toContain('"Copy it by hand: press and hold the name."');
    // Only the status lines get text; the topic is read, never written into the page.
    expect(HOME_SCRIPT.match(/textContent =/g)).toHaveLength(1);
  });

  it('hides the welcome card by sending the setting as JSON to its route, then reloads (#224)', () => {
    expect(HOME_SCRIPT).toContain('document.querySelectorAll("button[data-hide-welcome]")');
    expect(HOME_SCRIPT).toContain('fetch("/api/me/settings", {');
    expect(HOME_SCRIPT).toContain('body: JSON.stringify({ welcomeHidden: true }),');
    // It answers in its own status line when the save fails.
    expect(HOME_SCRIPT).toContain('querySelector("[data-home-status], [data-notify-status], [data-settings-status]")');
    expect(hideWelcomeButton('Hide')).toBe(
      '<span class="act"><button type="button" data-hide-welcome>Hide</button><span class="muted" data-settings-status role="status"></span></span>',
    );
  });
});
