// The phone page's one script (#170, ADR 0015): a button asks the phone where it is and saves that, rounded
// to about 1 km, as the home base; the notification buttons (#172) send their step, Copy puts the topic
// on the clipboard, Hide saves the welcome card hidden (#224), and a star adds a spot to the user's favourites or
// removes it (#268), flipping every star of that spot in place and then fetching /app to swap the new Your spots in (#276), and on the
// admin's requests page Accept or Turn down sends the decision, an accepted row becoming a mailto link (#270); on More, Suggest a
// spot searches places, lists them as choices with "None fits" (a map link, or the phone's location) and sends the suggestion, its
// markup in suggest-spot.ts (#274). On the phone page only, the window goes back to the top once the keyboard has
// closed (#319): that page is fixed to the screen (`body.app`), so it never scrolls by itself, yet a phone slides it
// up to show the field above its keyboard and leaves it there. The keyboard closed is the visible area
// (`visualViewport`) back to the window's height with no text field focused (a resize while typing never resets);
// as a fallback, a text field losing focus, after the keyboard's
// animation (300 ms, as iOS settles the page after it: resetting at once didn't hold on an iPhone 13 mini) and only
// when no other field took it. In the home-screen app iOS also shrinks the whole page for the keyboard and never
// grows it back, the bottom bar left halfway up (#319): the page's height is kept from when it loaded (again after a
// rotation), and once the keyboard has closed a page shorter than that gets that height back. `/app?debug`, or 5
// taps on the bottom bar's run line within 2 s (the home-screen app has no address bar), shows the heights in a
// yellow line at the top (the window, the visible area and its offset, the page, the kept height, the screen, the
// scroll), to measure what a phone does; never otherwise. Plain ES2017, no framework; the page reads fully
// without it. The CSP lets in this exact text only, by its hash, so the two change together
// (home-script.test.ts checks it). It never writes the place or the topic into the page or the console.

import { esc } from './html.ts';
import { icon } from './visuals.ts';

/** The script, exactly as it goes between `<script>` and `</script>`. */
export const HOME_SCRIPT = `(() => {
  const NOT_ALLOWED = "Location not allowed: nothing saved.";
  const NO_FIX = "Couldn't find your location: nothing saved.";
  const NOT_SAVED = "Couldn't save: sign in again and retry.";
  const TEST_SENT = "Test message sent.";
  const TEST_NOT_SENT = "Couldn't send the test message: try again.";
  const COPIED = "Copied.";
  const COPY_BY_HAND = "Copy it by hand: press and hold the name.";
  const round = (x) => Math.round(x * 100) / 100;
  const show = (status, text) => {
    if (status) status.textContent = text;
  };
  const say = (button, text) => show(button.parentElement.querySelector("[data-home-status], [data-notify-status], [data-settings-status]"), text);
  let pageTimer = 0;
  const pageSay = (text) => {
    clearTimeout(pageTimer);
    show(document.querySelector("[data-page-status]"), text);
    if (text) pageTimer = setTimeout(() => pageSay(""), 5000);
  };
  const failed = (button, text) => {
    say(button, text);
    button.disabled = false;
  };
  const TYPED = "input:not([type=checkbox]):not([type=radio]), textarea, select";
  if (document.body.classList.contains("app")) {
    const body = document.body;
    const height = () => Math.round(body.getBoundingClientRect().height);
    let full = height();
    const toTop = () => {
      window.scrollTo(0, 0);
      if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
      if (height() < full - 1) body.style.height = full + "px";
    };
    window.addEventListener("orientationchange", () => {
      body.style.height = "";
      setTimeout(() => {
        full = height();
      }, 500);
    });
    let line = null;
    const readout = () => {
      if (line) return;
      line = document.createElement("div");
      line.setAttribute("style", "position:fixed;top:env(safe-area-inset-top);left:0;right:0;z-index:99;padding:2px 6px;font:11px/1.3 monospace;background:#ff0;color:#000;pointer-events:none");
      body.append(line);
      setInterval(() => {
        const v = window.visualViewport;
        line.textContent = "win " + window.innerHeight + " · vv " + (v ? Math.round(v.height) + "@" + Math.round(v.offsetTop) : "-") + " · app " + height() + " · kept " + full + " · screen " + screen.height + " · y " + Math.round(window.scrollY);
      }, 500);
    };
    if (/[?&]debug(&|=|$)/.test(location.search)) readout();
    let taps = [];
    const run = document.querySelector(".bottom .run");
    if (run) run.addEventListener("click", () => {
      const now = Date.now();
      taps = taps.filter((t) => now - t < 2000).concat(now);
      if (taps.length >= 5) readout();
    });
    const view = window.visualViewport;
    if (view) view.addEventListener("resize", () => {
      const typing = document.activeElement && document.activeElement.matches && document.activeElement.matches(TYPED);
      if (!typing && view.height >= window.innerHeight * 0.9) toTop();
    });
    document.addEventListener("focusout", (event) => {
      if (!event.target.matches || !event.target.matches(TYPED)) return;
      setTimeout(() => {
        const next = document.activeElement;
        if (!next || !next.matches || !next.matches(TYPED)) toTop();
      }, 300);
    });
  }
  const save = (button, coords) => {
    fetch("/api/me/home", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ lat: round(coords.latitude), lon: round(coords.longitude) }),
      credentials: "same-origin",
    })
      .then((res) => {
        if (!res.ok || !(res.headers.get("content-type") || "").startsWith("application/json")) throw new Error(NOT_SAVED);
        location.reload();
      })
      .catch(() => failed(button, NOT_SAVED));
  };
  document.querySelectorAll("button[data-home]").forEach((button) => {
    button.addEventListener("click", () => {
      say(button, "");
      if (!navigator.geolocation) return failed(button, NOT_ALLOWED);
      button.disabled = true;
      navigator.geolocation.getCurrentPosition(
        (position) => save(button, position.coords),
        (error) => failed(button, error.code === 1 ? NOT_ALLOWED : NO_FIX),
        { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 },
      );
    });
  });
  document.querySelectorAll("button[data-notify]").forEach((button) => {
    button.addEventListener("click", () => {
      const step = button.getAttribute("data-notify");
      say(button, "");
      button.disabled = true;
      fetch("/api/me/notifications", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ step: step }),
        credentials: "same-origin",
      })
        .then((res) => {
          if (!res.ok || !(res.headers.get("content-type") || "").startsWith("application/json")) throw new Error(NOT_SAVED);
          if (step !== "test") return location.reload();
          return res.json().then((answer) => failed(button, answer.testSent ? TEST_SENT : TEST_NOT_SENT));
        })
        .catch(() => failed(button, NOT_SAVED));
    });
  });
  document.querySelectorAll("button[data-hide-welcome]").forEach((button) => {
    button.addEventListener("click", () => {
      say(button, "");
      button.disabled = true;
      fetch("/api/me/settings", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ welcomeHidden: true }),
        credentials: "same-origin",
      })
        .then((res) => {
          if (!res.ok || !(res.headers.get("content-type") || "").startsWith("application/json")) throw new Error(NOT_SAVED);
          location.reload();
        })
        .catch(() => failed(button, NOT_SAVED));
    });
  });
  const starred = (star, on) => {
    const label = star.getAttribute("aria-label") || "";
    star.setAttribute("aria-pressed", on ? "true" : "false");
    star.setAttribute("aria-label", on ? label.replace(/^Add (.*) to your spots$/, "Remove $1 from your spots") : label.replace(/^Remove (.*) from your spots$/, "Add $1 to your spots"));
    star.classList.toggle("on", on);
  };
  let favRefresh = 0;
  const refreshFav = () => {
    const current = document.querySelector("#fav .content");
    if (!current) return;
    const mine = ++favRefresh;
    fetch("/app", { credentials: "same-origin" })
      .then((res) => {
        if (!res.ok || !(res.headers.get("content-type") || "").startsWith("text/html")) throw new Error(NOT_SAVED);
        return res.text();
      })
      .then((text) => {
        const fresh = new DOMParser().parseFromString(text, "text/html").querySelector("#fav .content");
        if (fresh && mine === favRefresh) current.replaceChildren(...Array.from(fresh.childNodes).map((n) => document.importNode(n, true)));
      })
      .catch(() => {});
  };
  document.querySelectorAll("button[data-fav]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const id = button.getAttribute("data-fav");
      const on = button.getAttribute("aria-pressed") !== "true";
      button.disabled = true;
      fetch("/api/me/favourites", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ spotId: id, favourite: on }),
        credentials: "same-origin",
      })
        .then((res) => {
          if (!res.ok || !(res.headers.get("content-type") || "").startsWith("application/json")) throw new Error(NOT_SAVED);
          document.querySelectorAll("button[data-fav]").forEach((star) => {
            if (star.getAttribute("data-fav") === id) starred(star, on);
          });
          button.disabled = false;
          pageSay("");
          refreshFav();
        })
        .catch(() => {
          button.disabled = false;
          pageSay(NOT_SAVED);
        });
    });
  });
  const DECIDE_FAILED = "Couldn't save the decision: nothing changed, try again.";
  const deciding = (on) => document.querySelectorAll("button[data-request]").forEach((b) => {
    b.disabled = on;
  });
  document.querySelectorAll("button[data-request]").forEach((button) => {
    button.addEventListener("click", () => {
      const row = button.closest("[data-request-row]");
      const decision = button.getAttribute("data-decision");
      deciding(true);
      fetch("/api/admin/requests", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: button.getAttribute("data-request"), decision: decision }),
        credentials: "same-origin",
      })
        .then((res) => {
          if (!res.ok || !(res.headers.get("content-type") || "").startsWith("application/json")) throw new Error(DECIDE_FAILED);
          return res.json();
        })
        .then((answer) => {
          pageSay("");
          if (decision !== "accept") row.remove();
          else {
            const mail = document.createElement("a");
            mail.href = "mailto:" + answer.email.split("@").map(encodeURIComponent).join("@") + "?subject=powdog&body=" + encodeURIComponent("You're in: " + location.origin + "/app");
            mail.append("Accepted: tell " + answer.email + " ↗");
            row.replaceChildren(mail);
          }
          deciding(false);
        })
        .catch(() => {
          deciding(false);
          pageSay(DECIDE_FAILED);
        });
    });
  });
  document.querySelectorAll("button[data-copy]").forEach((button) => {
    button.addEventListener("click", () => {
      const code = button.parentElement.querySelector("code");
      if (!code || !navigator.clipboard) return say(button, COPY_BY_HAND);
      navigator.clipboard.writeText(code.textContent).then(
        () => say(button, COPIED),
        () => say(button, COPY_BY_HAND),
      );
    });
  });
  const SEARCH_FAILED = "Place search failed: try again.";
  const NONE_FOUND = "No place found: pick None fits.";
  const NAME_FIRST = "Type the spot's name first.";
  const PICK_FIRST = "Pick a place, or None fits.";
  const HERE_SET = "Your location is the spot's point, public on GitHub: use it on the top only.";
  const NOT_SENT = "Couldn't send: sign in again and retry.";
  const node = (tag, attrs, kids) => {
    const n = document.createElement(tag);
    Object.keys(attrs).forEach((k) => n.setAttribute(k, attrs[k]));
    n.append(...kids);
    return n;
  };
  const isJson = (res) => (res.headers.get("content-type") || "").startsWith("application/json");
  document.querySelectorAll("[data-suggest]").forEach((box) => {
    const part = (name) => box.querySelector("[data-suggest-" + name + "]");
    const status = part("status");
    const list = part("matches");
    let places = [];
    let here = null;
    const choice = (value, label) => node("label", {}, [node("input", { type: "radio", name: "suggest-pick", value: value }, []), label]);
    const placeRow = (p, i) => {
      const about = [p.admin, p.elevationM === null ? "" : p.elevationM + " m"].filter(Boolean).join(" · ");
      const kids = [choice(String(i), p.name), " ", node("span", { class: "muted" }, [about]), " ", node("a", { href: p.osm, target: "_blank", rel: "noopener" }, ["map ↗"])];
      p.near.forEach((s, j) => {
        kids.push(node("span", { class: "muted" }, [j ? ", " : " · already here? "]), node("a", { href: "/app/spot/" + encodeURIComponent(s.id) }, [s.name]), node("span", { class: "muted" }, [" " + s.km + " km"]));
      });
      return node("li", {}, kids);
    };
    list.addEventListener("change", (event) => {
      part("none").hidden = event.target.value !== "none";
    });
    part("point").addEventListener("input", () => {
      here = null;
    });
    part("search").addEventListener("click", () => {
      show(status, "");
      const name = part("name").value.trim();
      if (!name) return show(status, NAME_FIRST);
      part("search").disabled = true;
      fetch("/api/me/spot-search?name=" + encodeURIComponent(name) + "&country=" + encodeURIComponent(part("country").value), { credentials: "same-origin" })
        .then((res) => {
          if (!res.ok || !isJson(res)) throw new Error(SEARCH_FAILED);
          return res.json();
        })
        .then((answer) => {
          places = answer.matches;
          list.replaceChildren(...places.map(placeRow), node("li", {}, [choice("none", "None fits")]));
          part("none").hidden = true;
          part("pick").hidden = false;
          if (!places.length) show(status, NONE_FOUND);
        })
        .catch(() => show(status, SEARCH_FAILED))
        .then(() => {
          part("search").disabled = false;
        });
    });
    part("here").addEventListener("click", () => {
      show(status, "");
      if (!navigator.geolocation) return show(status, NOT_ALLOWED);
      navigator.geolocation.getCurrentPosition(
        (position) => {
          here = { lat: position.coords.latitude, lon: position.coords.longitude };
          part("point").value = "";
          show(status, HERE_SET);
        },
        (error) => show(status, error.code === 1 ? NOT_ALLOWED : NO_FIX),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
      );
    });
    part("send").addEventListener("click", () => {
      show(status, "");
      const picked = box.querySelector("input[name=suggest-pick]:checked");
      if (!picked) return show(status, PICK_FIRST);
      const body = { name: part("name").value, country: part("country").value, note: part("note").value };
      const link = part("point").value.trim();
      if (picked.value !== "none") {
        body.lat = places[Number(picked.value)].lat;
        body.lon = places[Number(picked.value)].lon;
      } else if (here) {
        body.lat = here.lat;
        body.lon = here.lon;
      } else if (link) body.point = link;
      if (part("credit").checked) body.credit = { name: part("credit-name").value };
      part("send").disabled = true;
      fetch("/api/me/spot-suggestions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        credentials: "same-origin",
      })
        .then((res) => {
          if (!isJson(res)) throw new Error(NOT_SENT);
          return res.json().then((answer) => {
            if (!res.ok) return show(status, answer.error ? "Not sent: " + answer.error : NOT_SENT);
            status.replaceChildren(node("a", { href: answer.url, target: "_blank", rel: "noopener" }, ["Sent: request #" + answer.issue]));
          });
        })
        .catch(() => show(status, NOT_SENT))
        .then(() => {
          part("send").disabled = false;
        });
    });
  });
})();`;

/**
 * The button the script listens to, with the line it answers in: the markup it relies on, in one place.
 * No handler in the markup (the CSP allows none); the script finds the button by `data-home`.
 */
export const homeButton = (label: string) =>
  `<button type="button" data-home>${label}</button><span class="muted" data-home-status role="status"></span>`;

/** A notification step's button (#172), with its own line to answer in: `data-notify` is the step it sends. */
export const notifyButton = (step: 'start' | 'test' | 'confirm' | 'off', label: string) =>
  `<span class="act"><button type="button" data-notify="${step}">${label}</button><span class="muted" data-notify-status role="status"></span></span>`;

/** The welcome card's Hide (#224), with its own line to answer in: `data-hide-welcome` saves it on the user. */
export const hideWelcomeButton = (label: string) =>
  `<span class="act"><button type="button" data-hide-welcome>${label}</button><span class="muted" data-settings-status role="status"></span></span>`;

/**
 * A spot's star (#268): `data-fav` is the spot it adds or removes, `aria-pressed` whether it's one of the user's
 * now. Both icons are drawn and the pressed state shows one (CSS), so the script flips it in place by its
 * attributes and class only, every star of that spot on the page at once. A `<button>`, so never inside an `<a>`.
 */
export const starButton = (spotId: string, on: boolean, name: string) =>
  `<button type="button" class="star${on ? ' on' : ''}" data-fav="${esc(spotId)}" aria-pressed="${on}" aria-label="${
    on ? `Remove ${esc(name)} from your spots` : `Add ${esc(name)} to your spots`
  }">${icon('star', 20)}${icon('starred', 20)}</button>`;

/**
 * A request's Accept or Turn down on the admin's page (#270): `data-request` is the request's id, never its
 * email, `data-decision` what it sends. Every request's buttons are off while one decision is on its way, so two
 * accepts never overlap on the Access group. Its row (`data-request-row`) becomes a mailto link once accepted, and
 * goes once turned down; a failure says so in the page's status line, the row left as it was.
 */
export const requestButton = (id: string, decision: 'accept' | 'decline', label: string) =>
  `<button type="button"${decision === 'decline' ? ' class="decline"' : ''} data-request="${esc(id)}" data-decision="${decision}">${label}</button>`;

/**
 * The page's one status line (#268): where a star says it couldn't save, as a star has no line of its own beside
 * it. One per page, empty (and taking no space) until the script writes to it, which clears it again.
 */
export const PAGE_STATUS = '<p class="pagestatus" data-page-status role="status" aria-live="polite"></p>';

/** The topic, already escaped, with a Copy button that reads it from the `<code>` beside it (#172). */
export const copyable = (escapedText: string) =>
  `<span class="copy"><code>${escapedText}</code><button type="button" data-copy>Copy</button><span class="muted" data-notify-status role="status"></span></span>`;

/** The script's CSP source: `script-src` lets in this script and nothing else. */
export const HOME_SCRIPT_HASH = "'sha256-VVKEibYjaCWYHSbdvDNfbDFPfaKcD1+OijI9bUomdBE='";
