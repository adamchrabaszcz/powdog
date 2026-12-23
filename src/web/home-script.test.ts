import { describe, expect, it } from 'vitest';
import { HOME_SCRIPT, HOME_SCRIPT_HASH, PAGE_STATUS, hideWelcomeButton, requestButton, starButton } from './home-script.ts';
import { suggestSpot } from './suggest-spot.ts';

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

  it('puts the phone page back at the top once the keyboard has closed (#319)', () => {
    // body.app is fixed to the screen, so the page never scrolls by itself; a phone slides it up for the keyboard.
    const block = HOME_SCRIPT.slice(HOME_SCRIPT.indexOf('const TYPED'), HOME_SCRIPT.indexOf('const save = '));
    expect(block).toContain('const TYPED = "input:not([type=checkbox]):not([type=radio]), textarea, select";');
    // Always reset, the window and the page's own scroll: a check of scrollY first missed iOS's shift.
    expect(block).toContain('const toTop = () => {\n      window.scrollTo(0, 0);\n      if (document.scrollingElement) document.scrollingElement.scrollTop = 0;\n');
    expect(block).not.toContain('if (window.scrollY)');
    // Only on the phone page: a spot's page and the requests page scroll normally, and a jump there would lose the place.
    expect(block).toContain('if (document.body.classList.contains("app")) {');
    expect(HOME_SCRIPT.match(/addEventListener\("focusout"/g)).toHaveLength(1);
    expect(HOME_SCRIPT.match(/addEventListener\("resize"/g)).toHaveLength(1);
    const phoneOnly = block.slice(block.indexOf('if (document.body.classList.contains("app")) {'));
    expect(phoneOnly).toContain('view.addEventListener("resize"');
    expect(phoneOnly).toContain('document.addEventListener("focusout"');
    // The keyboard closed: the visible area back to (nearly) the window's height, and no text field focused, so a
    // resize while typing (a floating keyboard, the address bar) never pushes the field under the keyboard.
    expect(block).toContain(
      'const view = window.visualViewport;\n    if (view) view.addEventListener("resize", () => {\n' +
        '      const typing = document.activeElement && document.activeElement.matches && document.activeElement.matches(TYPED);\n' +
        '      if (!typing && view.height >= window.innerHeight * 0.9) toTop();\n    });',
    );
    // The fallback: only a text field losing focus (a button tapped, disabled while it sends, or a Tab between links
    // never scrolls), after the keyboard's animation, as resetting at once didn't hold on an iPhone; and not when
    // the next field took the focus, so moving between fields doesn't jump.
    expect(block).toContain('if (!event.target.matches || !event.target.matches(TYPED)) return;');
    expect(block).toContain('if (!next || !next.matches || !next.matches(TYPED)) toTop();\n      }, 300);');
  });

  it('gives the phone page back the height it loaded with once the keyboard has closed, as iOS leaves it shrunk (#319)', () => {
    const block = HOME_SCRIPT.slice(HOME_SCRIPT.indexOf('if (document.body.classList.contains("app")) {'), HOME_SCRIPT.indexOf('const save = '));
    // Kept from the load, before any keyboard; measured on the page itself, as the window may shrink with it.
    expect(block).toContain('const height = () => Math.round(body.getBoundingClientRect().height);\n    let full = height();');
    // Restored with the reset, only when shorter: never taller than it loaded.
    const toTop = block.slice(block.indexOf('const toTop = () => {'), block.indexOf('window.addEventListener("orientationchange"'));
    expect(toTop).toContain('if (height() < full - 1) body.style.height = full + "px";');
    // A rotation drops the kept height and measures the new one once it has settled.
    expect(block).toContain('window.addEventListener("orientationchange", () => {\n      body.style.height = "";\n      setTimeout(() => {\n        full = height();\n      }, 500);\n    });');
  });

  it('shows the heights in a line at the top only with ?debug or 5 quick taps on the run line, as text (#319)', () => {
    const block = HOME_SCRIPT.slice(HOME_SCRIPT.indexOf('let line = null;'), HOME_SCRIPT.indexOf('const view = window.visualViewport;'));
    expect(block).toContain('if (/[?&]debug(&|=|$)/.test(location.search)) readout();');
    // The home-screen app has no address bar: 5 taps within 2 s on the bottom bar's run line.
    expect(block).toContain('const run = document.querySelector(".bottom .run");');
    expect(block).toContain('taps = taps.filter((t) => now - t < 2000).concat(now);\n      if (taps.length >= 5) readout();');
    // Once only, however often it's asked for.
    expect(block).toContain('const readout = () => {\n      if (line) return;');
    // On the phone page only, never on a spot's page or the requests page.
    expect(HOME_SCRIPT.indexOf('let line = null;')).toBeGreaterThan(HOME_SCRIPT.indexOf('if (document.body.classList.contains("app")) {'));
    expect(HOME_SCRIPT.match(/debug/g)).toHaveLength(1);
    // Numbers only, written as text; it can't be tapped, so it never gets in the way.
    expect(block).toContain('line.textContent = "win " + window.innerHeight + " · vv "');
    expect(block).toContain('pointer-events:none');
    expect(block).not.toContain('innerHTML');
    for (const pattern of ['/debug', 'debug=1', 'xdebug', 'debugger']) {
      const re = /[?&]debug(&|=|$)/;
      expect(re.test(`?${pattern}`), pattern).toBe(pattern === 'debug=1');
    }
    expect(/[?&]debug(&|=|$)/.test('?debug')).toBe(true);
    expect(/[?&]debug(&|=|$)/.test('?a=1&debug')).toBe(true);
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
    // Only the status lines get text, and ?debug's line its heights (#319); the topic is read, never written into the page.
    expect(HOME_SCRIPT.match(/[a-z]+\.textContent =/g)).toEqual(['status.textContent =', 'line.textContent =']);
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
    expect(handler).toContain('current.replaceChildren(...Array.from(fresh.childNodes).map((n) => document.importNode(n, true)));');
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

describe('the admin’s request buttons (#270)', () => {
  const handler = HOME_SCRIPT.slice(HOME_SCRIPT.indexOf('const DECIDE_FAILED'), HOME_SCRIPT.indexOf('button[data-copy]'));

  it('sends the request’s id and the decision as JSON to the admin route', () => {
    expect(handler).toContain('document.querySelectorAll("button[data-request]")');
    expect(handler).toContain('fetch("/api/admin/requests", {');
    expect(handler).toContain('method: "PUT"');
    expect(handler).toContain('body: JSON.stringify({ id: button.getAttribute("data-request"), decision: decision }),');
    expect(handler).toContain('credentials: "same-origin"');
  });

  it('turns every request’s buttons off while one decision is on its way, so two accepts never overlap, and the rest back on after it', () => {
    // Every button[data-request] on the page, not only the row's.
    expect(handler).toContain('const deciding = (on) => document.querySelectorAll("button[data-request]").forEach((b) => {\n    b.disabled = on;\n  });');
    expect(handler).not.toContain('row.querySelectorAll("button")');
    // Off before the request goes, back on after either answer.
    expect(handler.indexOf('deciding(true);')).toBeLessThan(handler.indexOf('fetch("/api/admin/requests"'));
    expect(handler).toContain('row.replaceChildren(mail);\n          }\n          deciding(false);');
    expect(handler.slice(handler.lastIndexOf('.catch'))).toContain('deciding(false);');
  });

  it('turns an accepted row into a mailto link from the answer, removes a turned-down one, and writes no markup', () => {
    expect(handler).toContain('if (decision !== "accept") row.remove();');
    expect(handler).toContain('document.createElement("a")');
    expect(handler).toContain('"?subject=powdog&body=" + encodeURIComponent("You\'re in: " + location.origin + "/app")');
    expect(handler).toContain('row.replaceChildren(mail);');
    expect(handler).not.toContain('innerHTML');
    expect(handler).not.toContain('reload');
  });

  it('says a failure in the page’s status line, the row usable again and unchanged', () => {
    expect(handler).toContain('.catch(() => {\n          deciding(false);\n          pageSay(DECIDE_FAILED);\n        });');
    expect(handler.slice(handler.lastIndexOf('.catch'))).not.toContain('replaceChildren');
  });

  it('are buttons by the request’s id, never its email, escaped', () => {
    expect(requestButton('id-1', 'accept', 'Accept')).toBe('<button type="button" data-request="id-1" data-decision="accept">Accept</button>');
    expect(requestButton('a"b', 'decline', 'Turn down')).toBe('<button type="button" class="decline" data-request="a&quot;b" data-decision="decline">Turn down</button>');
  });
});

describe('Suggest a spot (#274)', () => {
  const handler = HOME_SCRIPT.slice(HOME_SCRIPT.indexOf('const SEARCH_FAILED'));
  const form = suggestSpot({ open: true, mine: [] });

  it('finds every part it uses in the form More renders', () => {
    const parts = [...new Set([...handler.matchAll(/part\("([a-z-]+)"\)/g)].map((m) => m[1]))];
    expect(parts.sort()).toEqual(['country', 'credit', 'credit-name', 'here', 'matches', 'name', 'none', 'note', 'pick', 'point', 'search', 'send', 'status']);
    for (const p of parts) expect(form, p).toMatch(new RegExp(`data-suggest-${p}[ >]`));
    expect(handler).toContain('document.querySelectorAll("[data-suggest]")');
  });

  it('searches by the name and country, once a name is typed, listing the places as choices and None fits, built as elements', () => {
    expect(handler).toContain('if (!name) return show(status, NAME_FIRST);');
    expect(handler).toContain('fetch("/api/me/spot-search?name=" + encodeURIComponent(name) + "&country=" + encodeURIComponent(part("country").value), { credentials: "same-origin" })');
    expect(handler).toContain('list.replaceChildren(...places.map(placeRow), node("li", {}, [choice("none", "None fits")]));');
    // A place: its name as the choice, its region and height, its map, and the catalogue spots near it, linked.
    expect(handler).toContain('[p.admin, p.elevationM === null ? "" : p.elevationM + " m"].filter(Boolean).join(" · ")');
    expect(handler).toContain('node("a", { href: p.osm, target: "_blank", rel: "noopener" }, ["map ↗"])');
    expect(handler).toContain('[j ? ", " : " · already here? "]');
    expect(handler).toContain('node("a", { href: "/app/spot/" + encodeURIComponent(s.id) }, [s.name])');
    expect(handler).toContain('"Place search failed: try again."');
    expect(handler).toContain('"No place found: pick None fits."');
    expect(handler).not.toContain('innerHTML');
  });

  it('sends the picked place’s point, else the phone’s location, else the map link’s text as is, for the Worker to read', () => {
    expect(handler).toContain('if (!picked) return show(status, PICK_FIRST);');
    expect(handler).toContain('const body = { name: part("name").value, country: part("country").value, note: part("note").value };');
    const choose = handler.slice(handler.indexOf('if (picked.value !== "none")'), handler.indexOf('if (part("credit").checked)'));
    expect(choose.indexOf('places[Number(picked.value)].lat')).toBeLessThan(choose.indexOf('here.lat'));
    expect(choose.indexOf('here.lat')).toBeLessThan(choose.indexOf('body.point = link'));
    // The location the same prompt as the home base's; typing a link forgets it.
    expect(handler).toContain('navigator.geolocation.getCurrentPosition(');
    // The point goes into a public issue: at home it would publish the home.
    expect(handler).toContain('"Your location is the spot\'s point, public on GitHub: use it on the top only."');
    expect(handler).toContain('show(status, HERE_SET);');
    expect(handler).toContain('part("point").addEventListener("input", () => {\n      here = null;\n    });');
    expect(handler).toContain('if (part("credit").checked) body.credit = { name: part("credit-name").value };');
    expect(handler).toContain('fetch("/api/me/spot-suggestions", {\n        method: "POST",\n        headers: { "content-type": "application/json" },');
  });

  it('answers with a link to the request, or the Worker’s own plain words', () => {
    expect(handler).toContain('status.replaceChildren(node("a", { href: answer.url, target: "_blank", rel: "noopener" }, ["Sent: request #" + answer.issue]));');
    expect(handler).toContain('if (!res.ok) return show(status, answer.error ? "Not sent: " + answer.error : NOT_SENT);');
    expect(handler).toContain('.catch(() => show(status, NOT_SENT))');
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
