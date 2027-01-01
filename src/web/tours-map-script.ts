// The tours map's script (#338, ADR 0024): an ES module the Worker serves at /app/tours-map.js, loaded by a spot's
// page with `<script type="module" src>` (`script-src 'self'`). It reads the layers the page embeds (`#pd-tours`,
// `toursMapConfig`), and on the card's button fetches the spot's tours file once, lists its loops, and imports
// MapLibre from our own copy (docs/vendor/) to draw it: our sources and layers go on at every `style.load` (a view
// switch to another base style replaces it), never at `load`, which waits for every tile. A picked loop's descent is split by grade,
// its options on the face and its filter by the steps in tours-layers.ts, carried here as their own source. A
// missing file, a failed file, no WebGL or a base map that doesn't load each say so; the list works without the map.
// Once the file is in, it reads the spot's loop marks (#365, ADR 0026): a picked loop's details show everyone's ✓ and ⚑
// counts and the user's own ✓ and ⚑ buttons, which set or undo a mark; no marks read (signed out, failed), none shown.
// Plain DOM, no framework, no markup written as text; it fetches nothing but the file, the marks and MapLibre's own
// requests.

import type { ToursLayer } from '../core/tours/tours-file.ts';
import { loopMarksOf, markLine, modelledLine, problemChips } from './loop-marks-view.ts';
import { profileLabels, tourGpx, tourProfile } from './tour-export.ts';
import { climbShown, descentPieces, edgeVeil, exportTitle, faceLines, loopFilter, loopTitle, pinGroups, viewFor } from './tours-layers.ts';

/** The file's layers of a loop's way up and ride-out (`names` in the embedded config has the base, the descent and the ways down). */
const UP_LAYER = 'loop-up' satisfies ToursLayer;
const OUT_LAYER = 'loop-out' satisfies ToursLayer;
/** Where a GPX is explained for a watch: the tours guide's section, in the repository. */
export const WATCH_HELP = 'https://github.com/adamchrabaszcz/powdog/blob/main/docs/tours.md#taking-a-tour-along-gpx';

/** The file's steep slopes, polygons by class: what the profile's steep bands are made from. */
const STEEP_LAYER = 'steep' satisfies ToursLayer;

/** Where the Worker serves the script, behind the sign-in as every /app route. */
export const TOURS_MAP_PATH = '/app/tours-map.js';

/** The script, exactly as served. */
export const TOURS_MAP_SCRIPT = `const NO_FILE = "No tours map for this spot yet.";
const UNAVAILABLE = "Tours map unavailable right now.";
const NO_WEBGL = "This browser can't draw the map: the loops are listed below.";
const NO_MAP = "The map didn't load: the loops are listed below.";
const NO_BASE = "The base map didn't load: the lines are on a plain background.";
const LOADING = "Loading the tours map…";
const NOT_SAVED = "Couldn't save: sign in again and retry.";
const PICK_REASON = "Pick what's wrong first.";
const BULLETINS = "https://www.avalanches.org/";
const EMPTY = { type: "FeatureCollection", features: [] };
const UP = ${JSON.stringify(UP_LAYER)};
const OUT = ${JSON.stringify(OUT_LAYER)};
const STEEP = ${JSON.stringify(STEEP_LAYER)};
const WATCH = ${JSON.stringify(WATCH_HELP)};
const SVG = "http://www.w3.org/2000/svg";
const PROFILE = { width: 320, height: 124, top: 36, bottom: 6, side: 6 };
const tourGpx = ${String(tourGpx)};
const tourProfile = ${String(tourProfile)};
const profileLabels = ${String(profileLabels)};
const descentPieces = ${String(descentPieces)};
const faceLines = ${String(faceLines)};
const loopFilter = ${String(loopFilter)};
const climbShown = ${String(climbShown)};
const loopTitle = ${String(loopTitle)};
const exportTitle = ${String(exportTitle)};
const pinGroups = ${String(pinGroups)};
const viewFor = ${String(viewFor)};
const edgeVeil = ${String(edgeVeil)};
const markLine = ${String(markLine)};
const modelledLine = ${String(modelledLine)};
const loopMarksOf = ${String(loopMarksOf)};
const problemChips = ${String(problemChips)};

const node = (tag, attrs, kids) => {
  const n = document.createElement(tag);
  Object.keys(attrs).forEach((k) => n.setAttribute(k, attrs[k]));
  n.append(...kids);
  return n;
};

const drawn = (tag, attrs, kids) => {
  const n = document.createElementNS(SVG, tag);
  Object.keys(attrs).forEach((k) => n.setAttribute(k, attrs[k]));
  n.append(...kids);
  return n;
};

// This month on the phone's own clock (YYYY-MM): the month picker's latest, so the new month is there from local midnight.
const thisMonth = () => {
  const d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
};

const webgl = () => {
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch (e) {
    return false;
  }
};

const bounds = (features) => {
  const b = [[180, 90], [-180, -90]];
  const walk = (c) => {
    if (typeof c[0] !== "number") return c.forEach(walk);
    b[0][0] = Math.min(b[0][0], c[0]);
    b[0][1] = Math.min(b[0][1], c[1]);
    b[1][0] = Math.max(b[1][0], c[0]);
    b[1][1] = Math.max(b[1][1], c[1]);
  };
  features.forEach((f) => walk(f.geometry.coordinates));
  return b[0][0] <= b[1][0] ? b : null;
};

const facing = (c) => {
  const a = c[c.length - 1];
  const b = c[0];
  const dx = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
  return ((Math.atan2(dx, b[1] - a[1]) * 180) / Math.PI + 360) % 360;
};

const sameRegion = (a, b) => (!a && !b) || (!!a && !!b && a.feed === b.feed && a.region === b.region);

function setUp(card, config) {
  const part = (name) => card.querySelector("[data-tours-" + name + "]");
  const status = part("status");
  const say = (text) => {
    status.textContent = text;
  };
  const state = { view: "simple", base: "simple", three: false, picked: null, choosing: null, groups: [], pinData: EMPTY, pieces: EMPTY, veil: EMPTY, face: [], on: {}, file: null, map: null, pins: {}, ready: false, styleLoaded: false, blank: false, saved: null, tilt: null, marks: null, reporting: false, confirming: false };
  config.switches.forEach((s) => {
    state.on[s.id] = s.on;
  });

  const loops = () => state.file.features.filter((f) => f.properties.layer === config.names.main);
  const mainOf = (n) => loops().find((f) => f.properties.loop === n);
  const drop = (f) => {
    const c = f.geometry.coordinates;
    return Math.round((c[0][2] || 0) - (c[c.length - 1][2] || 0));
  };
  const km = (m) => Math.round(m / 100) / 10 + " km";
  const spotFeatures = () => {
    const mine = state.file.features.filter((f) => f.properties.layer === config.names.base || f.properties.layer === config.names.main);
    return mine.length ? mine : state.file.features;
  };
  const icon = (mode) => {
    const t = card.querySelector('template[data-tours-icon="' + mode + '"]');
    return t ? t.content.cloneNode(true) : document.createTextNode("");
  };
  const steepChip = (deg) => {
    const chip = node("span", { class: "tsteep", role: "img", "aria-label": "steepest " + deg + "°" }, [deg + "°"]);
    config.steep.forEach((c) => {
      if (deg >= c[0]) chip.style.background = c[1];
    });
    return chip;
  };

  function avalanche(region) {
    if (sameRegion(region, config.avalanche)) return [card.querySelector("template[data-tours-level]").content.cloneNode(true)];
    if (!region) return [node("span", { class: "muted" }, ["no bulletin region found"])];
    return [region.region + " ", node("a", { href: BULLETINS, target: "_blank", rel: "noopener" }, ["bulletin ↗"])];
  }

  // The legend's level is the picked loop's region's: the spot's level only for the spot's own region, never another's.
  function legendLevel(f) {
    const level = card.querySelector(".tlegend .tlevel");
    if (level) level.replaceChildren(...avalanche(f ? f.properties.avalanche || null : config.avalanche));
  }

  // A loop's way in riding order, from the file's own features: its pieces up, the descent, the ride-out. A loop
  // without a way up or a ride-out has none of those.
  function partsOf(n) {
    const mine = state.file.features.filter((x) => x.properties.loop === n);
    const of = (layer, name) => mine.filter((x) => x.properties.layer === layer).map((x) => ({ part: name, coords: x.geometry.coordinates }));
    return [...of(UP, "up"), ...of(config.names.main, "down"), ...of(OUT, "out")];
  }

  // The tour as a GPX file, built here from the loaded file and handed to the browser as a download: nothing fetched.
  function download(f) {
    const p = f.properties;
    const base = state.file.features.find((x) => x.properties.layer === config.names.base && x.properties.id === p.base);
    const meta = {
      title: exportTitle(p),
      built: (state.file.meta && state.file.meta.built) || "",
      base: base ? { name: base.properties.name, lon: base.geometry.coordinates[0], lat: base.geometry.coordinates[1], ele: base.properties.ele } : null,
      top: p.top || null,
    };
    const slug = exportTitle(p).normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const name = ((state.file.meta && state.file.meta.spot) || "tour") + "-" + (slug || "loop") + ".gpx";
    const url = URL.createObjectURL(new Blob([tourGpx(partsOf(p.loop), meta)], { type: "application/gpx+xml" }));
    const link = node("a", { href: url, download: name }, []);
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Height over distance: the way up dashed, the descent and ride-out solid, the steep stretches as bands under the
  // line in the safety colours, the figures written on it. Nothing, for a loop with fewer than two points.
  function profile(data, climb) {
    const w = PROFILE.width;
    const h = PROFILE.height;
    const inkOf = (id) => {
      const l = config.layers.find((x) => x.spec.id === id);
      return (l && l.spec.paint && l.spec.paint["line-color"]) || "#1f2329";
    };
    const ink = { up: inkOf("pd-up"), down: inkOf("pd-up"), out: inkOf("pd-out") };
    const pts = data.points;
    const total = pts[pts.length - 1].km || 1;
    const lo = Math.min(...pts.map((q) => q.ele));
    const hi = Math.max(...pts.map((q) => q.ele));
    const x = (k) => PROFILE.side + (k / total) * (w - 2 * PROFILE.side);
    const y = (e) => PROFILE.top + (hi > lo ? (1 - (e - lo) / (hi - lo)) : 0.5) * (h - PROFILE.top - PROFILE.bottom);
    const bands = data.steep.map((s) => {
      const c = config.steep.find((k) => k[0] === s.deg);
      return drawn("rect", { x: x(s.fromKm).toFixed(1), y: PROFILE.top, width: Math.max(1, x(s.toKm) - x(s.fromKm)).toFixed(1), height: h - PROFILE.top - PROFILE.bottom, fill: c ? c[1] : "none", "fill-opacity": "0.45" }, []);
    });
    // one line per part, each starting where the one before ended
    const lines = [];
    pts.forEach((q, i) => {
      const last = lines[lines.length - 1];
      if (!last || last.part !== q.part) lines.push({ part: q.part, d: i > 0 ? ["M" + x(pts[i - 1].km).toFixed(1) + " " + y(pts[i - 1].ele).toFixed(1)] : [] });
      const L = lines[lines.length - 1];
      L.d.push((L.d.length ? "L" : "M") + x(q.km).toFixed(1) + " " + y(q.ele).toFixed(1));
    });
    const strokes = lines.map((l) => drawn("path", Object.assign({ d: l.d.join(" "), fill: "none", stroke: ink[l.part], "stroke-width": "2", "stroke-linejoin": "round", "stroke-linecap": "round" }, l.part === "up" ? { "stroke-dasharray": "5 3" } : {}), []));
    const fig = data.figures;
    const labels = profileLabels(pts, PROFILE, 11);
    // a lift loop's stub hike is no climb (climbShown), left off as in the details
    const marks = [...(climb === null ? [] : [["↑ " + fig.gainM + " m", PROFILE.side, "start"]]), ["↔ " + fig.lengthKm + " km", w / 2, "middle"], ["∠ " + fig.steepestDeg + "°", w - PROFILE.side, "end"]];
    return drawn(
      "svg",
      { class: "tprofile", viewBox: "0 0 " + w + " " + h, role: "img", "aria-label": "Height profile: " + (climb === null ? "" : "climb " + fig.gainM + " m, ") + "length " + fig.lengthKm + " km, steepest " + fig.steepestDeg + "°. Heights " + Math.round(lo) + " to " + Math.round(hi) + " m." },
      [
        ...bands,
        ...strokes,
        ...marks.map((m) => drawn("text", { x: m[1], y: 13, "text-anchor": m[2] }, [m[0]])),
        ...[labels.start, labels.top, labels.end].filter((l) => l).map((l) => drawn("text", { x: l.x, y: l.y, class: "tpheight", "text-anchor": "middle" }, [l.text])),
      ],
    );
  }

  // The profile with its key under it (the safety colours of the bands, the day's avalanche level as the legend has it),
  // and the GPX button; none of them for a loop without a line to draw.
  function takeAlong(f, p, levelNodes) {
    // the steep bands are the terrain's slopes under the line (the map's own steep features), not the line's grade
    const slopes = state.file.features.filter((x) => x.properties.layer === STEEP);
    const data = tourProfile(partsOf(p.loop), config.steep, { gainM: p.gainM, lengthM: p.lengthM, steepestDeg: p.steepestDeg }, slopes);
    if (data.points.length < 2) return [];
    // the key is for the bands: only the classes drawn, and the day's level with them; no bands, no key
    const key = config.steep.filter((c) => data.steep.some((s) => s.deg === c[0])).map((c) => {
      const chip = node("span", { class: "tsteep" }, [c[0] + "°"]);
      chip.style.background = c[1];
      return chip;
    });
    const button = node("button", { type: "button", class: "tgpx", "aria-label": "Download this tour as a GPX file" }, [icon("download"), "GPX"]);
    button.addEventListener("click", () => download(f));
    const watch = node("a", { class: "twatch", href: WATCH, target: "_blank", rel: "noopener", "aria-label": "How to get it on your watch", title: "How to get it on your watch" }, [icon("watch")]);
    return [
      profile(data, climbShown(p.mode, p.gainM, config.liftHikeMinM)),
      ...(key.length ? [node("div", { class: "tpkey" }, [...key, node("span", { class: "tlevel" }, levelNodes())])] : []),
      node("div", { class: "tgpxrow" }, [button, watch, ...markButtons(f)]),
      ...confirmBox(f),
      ...reportBox(f),
    ];
  }

  // A loop's marks from the spot's (#365), by its mode and name: null without them (signed out, failed) or a name.
  const marksFor = (p) => (p.name ? loopMarksOf(state.marks, p.mode, p.name) : null);

  // A mark set (PUT) or undone (DELETE); the answer is the spot's marks again, and the picked loop's details are redrawn.
  // The button tapped is off until the answer, so a double tap sends once; a refusal turns it back on.
  function sendMark(method, body, f, button) {
    say("");
    if (button) button.disabled = true;
    const failed = (words) => {
      if (button) button.disabled = false;
      say(words);
    };
    fetch(config.marks.url, { method: method, headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" })
      .then((res) => {
        if (!(res.headers.get("content-type") || "").startsWith("application/json")) throw new Error(NOT_SAVED);
        return res.json().then((answer) => {
          if (!res.ok) return failed(answer.error ? "Not saved: " + answer.error : NOT_SAVED);
          state.marks = answer;
          if (body.kind === "problem") state.reporting = false;
          if (body.kind === "ridden") state.confirming = false;
          if (state.picked === f.properties.loop) details(f);
        });
      })
      .catch(() => failed(NOT_SAVED));
  }

  // The spot's marks, once per map open: none read, no counts and no buttons.
  function loadMarks() {
    fetch(config.marks.read, { credentials: "same-origin" })
      .then((res) => {
        if (!res.ok || !(res.headers.get("content-type") || "").startsWith("application/json")) throw new Error(NOT_SAVED);
        return res.json();
      })
      .then(
        (answer) => {
          state.marks = answer;
          if (state.picked !== null) details(mainOf(state.picked));
        },
        () => {},
      );
  }

  // Everyone's marks under a loop's title: ✓ how many rode it, ⚑ the open problems by reason, a dangerous one red with ⚠.
  function markChips(m) {
    if (!m) return [];
    const chips = problemChips(m.problems, config.marks.reasons, config.marks.dangerous).map((c) => node("span", { class: "tmchip" + (c.danger ? " danger" : "") }, [(c.danger ? "⚠ " : "⚑ ") + c.n + " " + c.label]));
    if (m.ridden > 0) chips.unshift(node("span", { class: "tmchip" }, ["✓ " + m.ridden]));
    return chips.length ? [node("div", { class: "tmarks" }, chips)] : [];
  }

  // The user's own marks beside the GPX: ✓ opens a confirm step (a mis-tap stores nothing) and undoes a mark at once
  // (a month when, once marked); ⚑ opens the report.
  function markButtons(f) {
    const p = f.properties;
    const m = marksFor(p);
    if (!m) return [];
    const at = { spot: config.marks.spot, mode: p.mode, loop: p.name };
    const line = () => markLine(f.geometry.coordinates, config.marks.toleranceM, config.marks.maxPoints);
    // marked, ✓ is an undo, not a disclosure: no aria-expanded
    const rideAttrs = Object.assign({ type: "button", class: "tmark", "aria-pressed": String(!!m.mine.ridden) }, m.mine.ridden ? {} : { "aria-expanded": String(state.confirming) }, { "aria-label": "Ridden it", title: "Ridden it" });
    const ridden = node("button", rideAttrs, [icon("tick")]);
    ridden.addEventListener("click", () => {
      if (m.mine.ridden) return sendMark("DELETE", Object.assign({ kind: "ridden" }, at), f, ridden);
      state.confirming = !state.confirming;
      state.reporting = false;
      details(f);
    });
    const flag = node("button", { type: "button", class: "tmark", "aria-pressed": String(!!m.mine.problem), "aria-expanded": String(state.reporting), "aria-label": "Report a problem", title: "Report a problem" }, [icon("flag")]);
    flag.addEventListener("click", () => {
      state.reporting = !state.reporting;
      state.confirming = false;
      details(f);
    });
    const kids = [ridden, flag];
    if (m.mine.ridden) {
      const when = node("input", { type: "month", max: thisMonth(), "aria-label": "When you rode it (optional)" }, []);
      when.value = m.mine.ridden.month || "";
      when.addEventListener("change", () => sendMark("PUT", Object.assign({ kind: "ridden", line: line() }, at, when.value ? { month: when.value } : {}), f));
      kids.push(node("label", { class: "twhen" }, ["when? ", when]));
    }
    return kids;
  }

  // The confirm step under the buttons, while ✓ is open on a loop not yet marked: the month (optional), Yes or Cancel.
  function confirmBox(f) {
    const p = f.properties;
    const m = marksFor(p);
    if (!m || !state.confirming || m.mine.ridden) return [];
    const at = { spot: config.marks.spot, mode: p.mode, loop: p.name };
    const when = node("input", { type: "month", max: thisMonth(), "aria-label": "When you rode it (optional)" }, []);
    const yes = node("button", { type: "button" }, ["✓ Yes, I rode it"]);
    yes.addEventListener("click", () => sendMark("PUT", Object.assign({ kind: "ridden", line: markLine(f.geometry.coordinates, config.marks.toleranceM, config.marks.maxPoints) }, at, when.value ? { month: when.value } : {}), f, yes));
    const cancel = node("button", { type: "button", class: "tclose" }, ["Cancel"]);
    cancel.addEventListener("click", () => {
      state.confirming = false;
      details(f);
    });
    return [node("div", { class: "treport" }, [node("b", {}, ["Ridden this loop?"]), node("label", { class: "twhen" }, ["when? ", when]), node("div", { class: "tsend" }, [yes, cancel])])];
  }

  // The report under the buttons, while ⚑ is open: the reasons as chips, an optional note, Send; Undo for one sent.
  function reportBox(f) {
    const p = f.properties;
    const m = marksFor(p);
    if (!m || !state.reporting) return [];
    const at = { spot: config.marks.spot, mode: p.mode, loop: p.name };
    let reason = m.mine.problem ? m.mine.problem.reason : null;
    const chips = config.marks.reasons.map((r) => {
      const chip = node("button", { type: "button", class: "tmchip" + (r[0] === config.marks.dangerous ? " danger" : ""), "aria-pressed": String(r[0] === reason) }, [r[1]]);
      chip.addEventListener("click", () => {
        reason = r[0];
        chips.forEach((c, i) => c.setAttribute("aria-pressed", String(config.marks.reasons[i][0] === reason)));
      });
      return chip;
    });
    const note = node("textarea", { rows: "2", maxlength: String(config.marks.noteMax), placeholder: "Note (optional)", "aria-label": "Note (optional)" }, []);
    const send = node("button", { type: "button" }, ["Send"]);
    send.addEventListener("click", () => {
      if (!reason) return say(PICK_REASON);
      sendMark("PUT", Object.assign({ kind: "problem", reason: reason, line: markLine(f.geometry.coordinates, config.marks.toleranceM, config.marks.maxPoints) }, at, note.value.trim() ? { note: note.value } : {}), f, send);
    });
    const acts = [send];
    if (m.mine.problem) {
      const undo = node("button", { type: "button", class: "tclose" }, ["Undo"]);
      undo.addEventListener("click", () => sendMark("DELETE", Object.assign({ kind: "problem" }, at), f));
      acts.push(undo);
    }
    return [node("div", { class: "treport" }, [node("div", { class: "treasons", role: "group", "aria-label": "What's wrong" }, chips), note, node("div", { class: "tsend" }, acts)])];
  }

  function details(f) {
    const box = part("details");
    if (!f) {
      box.hidden = true;
      return box.replaceChildren();
    }
    const p = f.properties;
    const levelNodes = () => avalanche(p.avalanche || null);
    const line = (label, kids) => node("div", {}, [node("dt", {}, [label]), node("dd", {}, kids)]);
    const zones = (p.zones || []).map((z) => node("li", {}, [node("b", {}, [z.name || "Park zone"]), " " + (z.rule || "") + (z.dogs && z.dogs !== "unknown" ? " · dogs: " + z.dogs : "")]));
    const close = node("button", { type: "button", class: "tclose", "aria-label": "Show all loops" }, ["×"]);
    close.addEventListener("click", () => pick(null));
    const climb = climbShown(p.mode, p.gainM, config.liftHikeMinM);
    const facts = [
      ...(climb === null ? [] : [line("Climb", ["↑ " + climb + " m"])]),
      line("Descent", ["↓ " + drop(f) + " m · " + km(p.descentM)]),
      line("Loop", [km(p.lengthM)]),
      line("Ride out", [p.rideOutM + " m"]),
      line("Steepest", [steepChip(p.steepestDeg)]),
      line("Aspects", [(p.aspects || []).join(", ") || "–"]),
      line("Avalanche", levelNodes()),
    ];
    if (zones.length) facts.push(line("Park zones", [node("ul", { class: "tzones" }, zones)]));
    const m = marksFor(p);
    box.replaceChildren(
      node("div", { class: "thead" }, [icon(p.mode), node("b", {}, [loopTitle(p)]), close]),
      ...markChips(m),
      node("dl", { class: "tfacts" }, facts),
      ...takeAlong(f, p, levelNodes),
      node("p", { class: "muted" }, [modelledLine(config.modelled, m ? m.ridden : 0)]),
    );
    box.hidden = false;
  }

  function row(f) {
    const p = f.properties;
    const climb = climbShown(p.mode, p.gainM, config.liftHikeMinM);
    const button = node("button", { type: "button", class: "tloop", "data-loop": String(p.loop), "aria-pressed": "false" }, [
      icon(p.mode),
      node("span", { class: "tname" }, [loopTitle(p)]),
      ...(climb === null ? [] : [node("span", { class: "tfig", "aria-label": "climb " + climb + " m" }, ["↑" + climb])]),
      node("span", { class: "tfig", "aria-label": "descent " + drop(f) + " m" }, ["↓" + drop(f)]),
      steepChip(p.steepestDeg),
    ]);
    button.addEventListener("click", () => pick(state.picked === p.loop ? null : p.loop));
    return node("li", {}, [button]);
  }

  // One pin per place: its loops busiest first, the pin's source filled from them (pinGroups).
  function places() {
    state.groups = pinGroups(state.file.features, config.names.base, config.names.main);
    state.pinData = {
      type: "FeatureCollection",
      features: state.groups.map((g) => ({
        type: "Feature",
        properties: { id: g.loops[0], loops: g.loops, count: g.loops.length, mode: g.mode, name: g.name },
        geometry: { type: "Point", coordinates: [g.lon, g.lat] },
      })),
    };
  }

  // A pin with several loops: its name and their number, then a row for each, the list's own rows.
  function chooser(g) {
    const box = part("details");
    const close = node("button", { type: "button", class: "tclose", "aria-label": "Show all loops" }, ["×"]);
    close.addEventListener("click", () => pick(null));
    const own = g.loops.map(mainOf).filter((f) => !!f);
    box.replaceChildren(
      node("div", { class: "thead" }, [icon(g.mode), node("b", {}, [g.name || (g.mode === "lift" ? "Lift station" : "Car park")]), node("span", { class: "muted" }, [own.length + " loops"]), close]),
      node("ul", { class: "tloops" }, own.map(row)),
    );
    box.hidden = false;
  }

  function list() {
    const all = loops().slice().sort((a, b) => b.properties.runs - a.properties.runs);
    const kids = [];
    [["split", "Split"], ["lift", "Lift"]].forEach((g) => {
      const mine = all.filter((f) => f.properties.mode === g[0]);
      if (mine.length) kids.push(node("h3", {}, [g[1]]), node("ul", { class: "tloops" }, mine.map(row)));
    });
    part("list").replaceChildren(...(kids.length ? kids : [node("p", { class: "muted" }, ["No loops modelled here."])]));
  }

  function credits() {
    const kids = [];
    (state.file.meta && state.file.meta.sources ? state.file.meta.sources : []).forEach((s) => kids.push(node("a", { href: s.url, target: "_blank", rel: "noopener" }, [s.credit]), " · "));
    part("credits").replaceChildren(...kids, config.credits.join(" · "));
  }

  function links() {
    const map = state.map;
    let b = null;
    let c = null;
    let z = 13;
    if (map) {
      const v = map.getBounds();
      b = [[v.getWest(), v.getSouth()], [v.getEast(), v.getNorth()]];
      c = map.getCenter();
      z = Math.round(map.getZoom());
    } else if (state.file) {
      b = bounds(spotFeatures());
      if (b) c = { lng: (b[0][0] + b[1][0]) / 2, lat: (b[0][1] + b[1][1]) / 2 };
    }
    if (!b || !c) return;
    const r = (x) => String(Math.round(x * 1e5) / 1e5);
    const values = { z: String(z), lat: r(c.lat), lon: r(c.lng), s: r(b[0][1]), w: r(b[0][0]), n: r(b[1][1]), e: r(b[1][0]) };
    part("sheet").querySelectorAll("a[data-link]").forEach((a) => {
      a.href = a.getAttribute("data-link").replace(/\\{(z|lat|lon|s|w|n|e)\\}/g, (m, k) => values[k]);
    });
  }

  function hatch() {
    const size = config.zone.hatchPx * 2;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    ctx.strokeStyle = config.zone.colour;
    ctx.globalAlpha = config.zone.hatchOpacity;
    ctx.lineWidth = 2;
    ctx.beginPath();
    [-size, 0, size].forEach((d) => {
      ctx.moveTo(d, size);
      ctx.lineTo(d + size, 0);
    });
    ctx.stroke();
    return ctx.getImageData(0, 0, size, size);
  }

  function addOurs() {
    const map = state.map;
    const style = map.getStyle();
    const label = (style.layers.find((l) => l.type === "symbol") || {}).id;
    Object.keys(state.pins).forEach((id) => {
      if (!map.hasImage(id)) map.addImage(id, state.pins[id], { pixelRatio: 2 });
    });
    if (!map.hasImage("pd-hatch")) map.addImage("pd-hatch", hatch(), { pixelRatio: 2 });
    Object.keys(config.sources).forEach((id) => {
      if (map.getSource(id)) return;
      const data = id === config.file ? state.file : id === config.pick ? state.pieces : id === config.pinSource ? state.pinData : id === config.veil ? state.veil : null;
      map.addSource(id, data ? Object.assign({}, config.sources[id], { data: data }) : config.sources[id]);
    });
    const view = config.views[state.view];
    if (view.hillshade !== null && !map.getLayer("pd-hillshade")) map.addLayer({ id: "pd-hillshade", type: "hillshade", source: config.shade, paint: { "hillshade-exaggeration": view.hillshade } }, label);
    config.layers.forEach((l) => {
      if (!map.getLayer(l.spec.id) && !(l.text && !style.glyphs)) map.addLayer(l.spec);
    });
  }

  function applyView() {
    const map = state.map;
    const view = config.views[state.view];
    if (view.neutral) {
      const ground = new RegExp(config.neutral.layers);
      map.getStyle().layers.forEach((l) => {
        if (l.type !== "fill" || l.id.indexOf("pd-") === 0 || !ground.test(l.id)) return;
        map.setPaintProperty(l.id, "fill-color", config.neutral.colour);
        map.setPaintProperty(l.id, "fill-opacity", config.neutral.opacity);
      });
    }
    map.setTerrain(view.terrain ? { source: config.dem, exaggeration: config.terrain.exaggeration } : null);
  }

  function refresh() {
    const map = state.map;
    config.layers.forEach((l) => {
      const id = l.spec.id;
      if (!map.getLayer(id)) return;
      let on = l.group ? state.on[l.group] : true;
      if ((l.picked || l.face) && state.picked === null) on = false;
      map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
      if (l.loopKey) map.setFilter(id, loopFilter(l.spec.filter, l.loopKey, state.picked !== null ? state.picked : state.choosing));
      if (l.face) map.setFilter(id, ["all", l.spec.filter, ["in", ["id"], ["literal", state.face]]]);
    });
  }

  function camera() {
    const view = config.views[state.view];
    const f = state.picked === null ? null : mainOf(state.picked);
    const shown = state.picked !== null ? [state.picked] : state.choosing;
    const box = bounds(shown ? state.file.features.filter((x) => shown.indexOf(x.properties.loop) >= 0) : spotFeatures());
    if (!box) return;
    const bearing = view.terrain && f ? facing(f.geometry.coordinates) : 0;
    const pitch = view.terrain ? (f ? config.terrain.pitchLoop : config.terrain.pitchNone) : 0;
    const at = state.map.cameraForBounds(box, { padding: config.paddingPx, bearing: bearing });
    if (at) state.map.jumpTo(Object.assign({}, at, { bearing: bearing, pitch: pitch }));
  }

  // The map and the list follow what is picked, or what a pin's chooser offers.
  function show() {
    card.querySelectorAll("[data-loop]").forEach((b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-loop") === String(state.picked))));
    if (!state.ready) return;
    state.map.getSource(config.pick).setData(state.pieces);
    refresh();
    camera();
  }

  function pick(n) {
    state.picked = n;
    state.choosing = null;
    state.reporting = false;
    state.confirming = false;
    const f = n === null ? null : mainOf(n);
    state.pieces = f ? descentPieces(f.geometry.coordinates, f.properties.grade || []) : EMPTY;
    state.face = f ? faceLines(state.file.features, f.geometry.coordinates, config.faceWithinM, config.names.down) : [];
    details(f);
    legendLevel(f);
    show();
  }

  // A pin with several loops: only its loops on the map, and the chooser in the details box.
  function choose(g) {
    state.picked = null;
    state.choosing = g.loops;
    state.pieces = EMPTY;
    state.face = [];
    chooser(g);
    legendLevel(null);
    show();
  }

  // Where the map is now: what a view switch keeps (#434).
  // A tilt still easing counts as the angle it's heading for, not a halfway one (#434 review: 3D, then Topo at once).
  const grab = () => ({
    center: state.map.getCenter(),
    zoom: state.map.getZoom(),
    bearing: state.map.getBearing(),
    pitch: state.tilt !== null ? state.tilt : state.map.getPitch(),
  });

  // A view switch never moves the map: the same place, zoom and rotation, only tilted for 3D on (the loop's angle when
  // one is picked) and flat for 3D off. A new base style may carry a start position of its own, so the camera is held
  // across the style's load and put back at style.load.
  function setView(v) {
    if (!state.map || v === state.view || !config.views[v]) return;
    const was = config.views[state.view];
    const before = JSON.stringify(was.style);
    const keep = state.saved || grab();
    if (config.views[v].terrain !== was.terrain) keep.pitch = config.views[v].terrain ? (state.picked !== null ? config.terrain.pitchLoop : config.terrain.pitchNone) : 0;
    state.view = v;
    if (state.blank || JSON.stringify(config.views[v].style) !== before) {
      state.saved = keep;
      state.ready = false;
      state.styleLoaded = false;
      state.blank = false;
      say("");
      state.map.setStyle(config.views[v].style, { diff: false });
    } else if (state.ready) {
      applyView();
      state.map.jumpTo({ center: keep.center, zoom: keep.zoom, bearing: keep.bearing });
      if (keep.pitch !== state.map.getPitch()) {
        state.tilt = keep.pitch;
        state.map.easeTo({ pitch: keep.pitch });
      }
    }
  }

  // The base (Simple or Topo) and the 3D toggle make the view; switching one keeps the other.
  function chooseView(base, three) {
    if (!state.map) return;
    state.base = base;
    state.three = three;
    part("views").querySelectorAll("[data-base]").forEach((b) => b.setAttribute("aria-pressed", String(b.getAttribute("data-base") === base)));
    part("3d").setAttribute("aria-pressed", String(three));
    setView(viewFor(base, three));
  }

  function noMap(text) {
    say(text);
    part("frame").hidden = true;
  }

  function start(gl) {
    let map;
    try {
      const box = bounds(spotFeatures());
      map = new gl.Map(Object.assign({ container: part("map"), style: config.views.simple.style, maxPitch: config.terrain.maxPitch, attributionControl: false }, box ? { bounds: box, fitBoundsOptions: { padding: config.paddingPx } } : {}));
    } catch (e) {
      return noMap(NO_WEBGL);
    }
    state.map = map;
    map.addControl(new gl.NavigationControl({ visualizePitch: true }), "top-right");
    map.addControl(new gl.ScaleControl(), "bottom-left");
    // The credits compact on every width: open as the map appears, folded after a while (as a drag folds them); the
    // control opens them by itself only when it's added, so a view switch leaves them as they are; ⓘ toggles them.
    map.addControl(new gl.AttributionControl({ compact: true }), "bottom-right");
    setTimeout(() => {
      const box = map.getContainer().querySelector(".maplibregl-ctrl-attrib");
      if (box) box.classList.remove("maplibregl-compact-show");
    }, config.creditsOpenMs);
    map.on("style.load", () => {
      state.styleLoaded = true;
      addOurs();
      applyView();
      state.ready = true;
      map.getSource(config.pick).setData(state.pieces);
      refresh();
      // opening frames the spot; after a view switch the camera from before it goes back
      if (state.saved) {
        map.jumpTo(state.saved);
        state.saved = null;
      } else camera();
    });
    map.on("error", () => {
      if (state.styleLoaded || state.blank) return;
      state.blank = true;
      say(NO_BASE);
      map.setStyle(config.blank, { diff: false });
    });
    map.on("moveend", links);
    // the tilt's ease is over (ended, or stopped by a drag): the map's own pitch counts again (MapLibre has no isEasing)
    map.on("moveend", () => {
      state.tilt = null;
    });
    // A pin with one loop picks it, as its row in the list does (#369); with several it opens the chooser (#383).
    map.on("click", config.baseLayer, (e) => {
      const id = e.features && e.features[0] ? e.features[0].properties.id : null;
      const g = state.groups.find((x) => x.loops[0] === id);
      if (!g) return;
      if (g.loops.length === 1) pick(g.loops[0]);
      else choose(g);
    });
    map.on("mouseenter", config.baseLayer, () => { map.getCanvas().style.cursor = "pointer"; });
    map.on("mouseleave", config.baseLayer, () => { map.getCanvas().style.cursor = ""; });
  }

  function drawMap() {
    if (!webgl()) return noMap(NO_WEBGL);
    document.head.append(node("link", { rel: "stylesheet", href: config.maplibre.css }, []));
    // the pins, one image per base kind (P car park, L lift station, #369)
    const pinsReady = Object.keys(config.pins).map((id) => {
      const pin = new Image(48, 59);
      state.pins[id] = pin;
      const ready = new Promise((resolve, reject) => {
        pin.onload = resolve;
        pin.onerror = reject;
      });
      pin.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(config.pins[id]);
      return ready;
    });
    Promise.all([import(config.maplibre.module)].concat(pinsReady)).then((loaded) => start(loaded[0]), () => noMap(NO_MAP));
  }

  const toggle = part("layers");
  const sheet = part("sheet");
  sheet.replaceChildren(
    node("fieldset", {}, [
      node("legend", {}, ["Layers"]),
      ...config.switches.map((s) => {
        const input = node("input", { type: "checkbox" }, []);
        input.checked = state.on[s.id];
        input.addEventListener("change", () => {
          state.on[s.id] = input.checked;
          if (state.ready) refresh();
        });
        return node("label", {}, [input, " " + s.label]);
      }),
    ]),
    node("ul", { class: "tlinks" }, config.links.map((l) => node("li", {}, [node("a", { "data-link": l.url, target: "_blank", rel: "noopener" }, [l.label + " ↗"])]))),
    node("p", { class: "muted tcredits", "data-tours-credits": "" }, []),
  );
  toggle.addEventListener("click", () => {
    const open = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(open));
    sheet.hidden = !open;
    if (open) links();
  });
  part("views").querySelectorAll("[data-base]").forEach((b) => b.addEventListener("click", () => chooseView(b.getAttribute("data-base"), state.three)));
  part("3d").addEventListener("click", () => chooseView(state.base, !state.three));
  // Esc closes a pin's chooser: back to all loops.
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.choosing) pick(null);
  });

  const opener = part("open");
  opener.addEventListener(
    "click",
    () => {
      opener.hidden = true;
      part("box").hidden = false;
      say(LOADING);
      fetch(config.url, { credentials: "same-origin" })
        .then((res) => {
          if (res.status === 404) throw new Error(NO_FILE);
          if (!res.ok || !(res.headers.get("content-type") || "").startsWith("application/json")) throw new Error(UNAVAILABLE);
          return res.json();
        })
        .then(
          (file) => {
            say("");
            state.file = file;
            // the fade at the model's edge, from the box the file was built on; a file from before it had one has none
            state.veil = edgeVeil(file.meta && file.meta.box, config.edge.insetM, config.edge.opacity);
            places();
            list();
            credits();
            loadMarks();
            drawMap();
          },
          (error) => {
            say(error.message === NO_FILE ? NO_FILE : UNAVAILABLE);
            part("frame").hidden = true;
          },
        );
    },
    { once: true },
  );
}

const card = document.querySelector("[data-tours-card]");
const embedded = document.getElementById("pd-tours");
if (card && embedded) setUp(card, JSON.parse(embedded.textContent));
`;
