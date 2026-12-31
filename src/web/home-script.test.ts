import { describe, expect, it } from 'vitest';
import { HOME_SCRIPT, HOME_SCRIPT_HASH, PAGE_STATUS, hideWelcomeButton, reportDoneButton, requestButton, starButton } from './home-script.ts';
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

  it('leaves the keyboard to the CSS: no scrolling back, no viewport watching (#319)', () => {
    // Measured on an iPhone: iOS held the page scrolled however often a script reset it. The phone page is pinned to
    // the screen instead (style.ts), so there's nothing to scroll, and no script fights the keyboard.
    for (const gone of ['scrollTo', 'visualViewport', 'focusout', 'scrollTop']) expect(HOME_SCRIPT, gone).not.toContain(gone);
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

describe('a loop problem’s Done on the admin’s page (#365)', () => {
  const handler = HOME_SCRIPT.slice(HOME_SCRIPT.indexOf('const DONE_FAILED'), HOME_SCRIPT.indexOf('const SEARCH_FAILED'));

  it('sends the problem’s id as JSON to the admin route and removes its row once closed', () => {
    expect(handler).toContain('document.querySelectorAll("button[data-loop-report]")');
    expect(handler).toContain('fetch("/api/admin/loop-reports", {');
    expect(handler).toContain('method: "PUT"');
    expect(handler).toContain('body: JSON.stringify({ id: button.getAttribute("data-loop-report") }),');
    expect(handler).toContain('button.closest("[data-report-row]").remove();');
    expect(handler).not.toContain('innerHTML');
  });

  it('says a failure in the page’s status line, the button usable again', () => {
    expect(handler).toContain('.catch(() => {\n          button.disabled = false;\n          pageSay(DONE_FAILED);\n        });');
  });

  it('is a button by the problem’s id, escaped', () => {
    expect(reportDoneButton('a"b')).toBe('<button type="button" data-loop-report="a&quot;b">Done</button>');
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
