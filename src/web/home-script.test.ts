import { describe, expect, it } from 'vitest';
import { HOME_SCRIPT, HOME_SCRIPT_HASH, PAGE_STATUS, hideWelcomeButton, starButton } from './home-script.ts';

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
    // Only Your spots' refresh (#276) writes markup, and that from the Worker's own page.
    expect(HOME_SCRIPT.match(/innerHTML/g)).toHaveLength(2);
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

  it('stars a spot by sending it as JSON to its route, then flips every star of that spot in place, opening no row (#268)', () => {
    expect(HOME_SCRIPT).toContain('document.querySelectorAll("button[data-fav]")');
    expect(HOME_SCRIPT).toContain('fetch("/api/me/favourites", {');
    expect(HOME_SCRIPT).toContain('body: JSON.stringify({ spotId: id, favourite: on }),');
    // A star inside a row's summary must not open or close it.
    expect(HOME_SCRIPT).toContain('event.preventDefault();\n      event.stopPropagation();');
    // No reload: each star of the spot gets its new state and words.
    expect(HOME_SCRIPT).toContain('if (star.getAttribute("data-fav") === id) starred(star, on);');
    expect(HOME_SCRIPT).toContain('star.setAttribute("aria-pressed", on ? "true" : "false");');
    expect(HOME_SCRIPT).toContain('star.classList.toggle("on", on);');
    const handler = HOME_SCRIPT.slice(HOME_SCRIPT.indexOf('const starred'), HOME_SCRIPT.indexOf('button[data-copy]'));
    expect(handler).not.toContain('reload');
  });

  it('after a star saves, swaps Your spots’ content for the one in a fresh /app, the latest answer only, silently leaving it on any failure (#276)', () => {
    const handler = HOME_SCRIPT.slice(HOME_SCRIPT.indexOf('let favRefresh'), HOME_SCRIPT.indexOf('button[data-copy]'));
    expect(handler).toContain('fetch("/app", { credentials: "same-origin" })');
    expect(handler).toContain('startsWith("text/html")');
    expect(handler).toContain('new DOMParser().parseFromString(text, "text/html").querySelector("#fav .content")');
    expect(handler).toContain('current.innerHTML = fresh.innerHTML');
    // Two quick taps: only the latest refresh is applied.
    expect(handler).toContain('const mine = ++favRefresh;');
    expect(handler).toContain('if (fresh && mine === favRefresh)');
    // No Your spots on the page (a spot's page): nothing fetched. A failure changes nothing.
    expect(handler).toContain('if (!current) return;');
    expect(handler).toContain('.catch(() => {});');
    // It runs after a successful save, not on a failed one, and never reloads.
    expect(handler).toContain('pageSay("");\n          refreshFav();');
    expect(handler.slice(handler.indexOf('.catch(() => {\n          button.disabled'))).not.toContain('refreshFav');
    expect(handler).not.toContain('reload');
  });

  it('says when a star couldn’t be saved, in the page’s one status line, leaving the star as it was, and clears it (#268)', () => {
    const handler = HOME_SCRIPT.slice(HOME_SCRIPT.indexOf('const starred'), HOME_SCRIPT.indexOf('button[data-copy]'));
    // A failure: the star usable again, its state untouched, NOT_SAVED in the page's line.
    expect(handler).toContain('.catch(() => {\n          button.disabled = false;\n          pageSay(NOT_SAVED);\n        });');
    expect(handler.slice(handler.lastIndexOf('.catch'))).not.toContain('starred(');
    // A later success clears it.
    expect(handler).toContain('button.disabled = false;\n          pageSay("");');
    expect(HOME_SCRIPT).toContain('show(document.querySelector("[data-page-status]"), text);');
    expect(HOME_SCRIPT).toContain('if (text) pageTimer = setTimeout(() => pageSay(""), 5000);');
    expect(PAGE_STATUS).toBe('<p class="pagestatus" data-page-status role="status" aria-live="polite"></p>');
  });
});

describe('starButton (#268)', () => {
  it('is a button the script finds by data-fav, pressed and filled for a favourite, named with the spot, escaped', () => {
    const off = starButton('spot-a', false, 'Śnieżnik <top>');
    expect(off).toMatch(/^<button type="button" class="star" data-fav="spot-a" aria-pressed="false" aria-label="Add Śnieżnik &lt;top&gt; to your spots">/);
    // Both icons, the state showing one, so the script never writes markup.
    expect(off).toContain('<svg class="ico ico-star"');
    expect(off).toContain('<svg class="ico ico-starred"');
    expect(starButton('spot-a', true, 'Śnieżnik')).toMatch(/^<button type="button" class="star on" data-fav="spot-a" aria-pressed="true" aria-label="Remove Śnieżnik from your spots">/);
    expect(starButton('a"b', false, 'X')).toContain('data-fav="a&quot;b"');
  });
});
