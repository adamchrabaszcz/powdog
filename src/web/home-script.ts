// The phone page's one script (#170, ADR 0015): a button asks the phone where it is and saves that, rounded
// to about 1 km, as the home base. Plain ES2017, no framework; the page reads fully without it. The CSP
// lets in this exact text only, by its hash, so the two change together (home-script.test.ts checks it).
// It never writes the place into the page or the console.

/** The script, exactly as it goes between `<script>` and `</script>`. */
export const HOME_SCRIPT = `(() => {
  const NOT_ALLOWED = "Location not allowed: nothing saved.";
  const NO_FIX = "Couldn't find your location: nothing saved.";
  const NOT_SAVED = "Couldn't save: sign in again and retry.";
  const round = (x) => Math.round(x * 100) / 100;
  const say = (button, text) => {
    const status = button.parentElement.querySelector("[data-home-status]");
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
})();`;

/**
 * The button the script listens to, with the line it answers in: the markup it relies on, in one place.
 * No handler in the markup (the CSP allows none); the script finds the button by `data-home`.
 */
export const homeButton = (label: string) =>
  `<button type="button" data-home>${label}</button><span class="muted" data-home-status role="status"></span>`;

/** The script's CSP source: `script-src` lets in this script and nothing else. */
export const HOME_SCRIPT_HASH = "'sha256-Oie3G4tQCQr+/9MeE08LRarEig2NY/ArVtq7mIDOrFI='";
