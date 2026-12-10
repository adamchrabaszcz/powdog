// The phone page's one script (#170, ADR 0015): a button asks the phone where it is and saves that, rounded
// to about 1 km, as the home base; the notification buttons (#172) send their step, Copy puts the topic
// on the clipboard, and Hide saves the welcome card hidden (#224). Plain ES2017, no framework; the page
// reads fully without it. The CSP lets in this exact text only, by its hash, so the two change together
// (home-script.test.ts checks it). It never writes the place or the topic into the page or the console.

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
  const say = (button, text) => {
    const status = button.parentElement.querySelector("[data-home-status], [data-notify-status], [data-settings-status]");
    if (status) status.textContent = text;
  };
  const failed = (button, text) => {
    say(button, text);
    button.disabled = false;
  };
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

/** The topic, already escaped, with a Copy button that reads it from the `<code>` beside it (#172). */
export const copyable = (escapedText: string) =>
  `<span class="copy"><code>${escapedText}</code><button type="button" data-copy>Copy</button><span class="muted" data-notify-status role="status"></span></span>`;

/** The script's CSP source: `script-src` lets in this script and nothing else. */
export const HOME_SCRIPT_HASH = "'sha256-2EMssGcVXSSk2ctTyI46Jv5vkyEnE0SMxYHUo+Neum8='";
