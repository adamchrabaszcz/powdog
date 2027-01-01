import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAPLIBRE, TOURS_MAP, toursMapConfig, climbShown, descentPieces, edgeVeil, exportTitle, faceLines, loopFilter, loopTitle, pinGroups, viewFor } from './tours-layers.ts';
import { TOURS_MAP_PATH, TOURS_MAP_SCRIPT, WATCH_HELP } from './tours-map-script.ts';
import { profileLabels, tourGpx, tourProfile } from './tour-export.ts';
import { loopMarksOf, markLine, modelledLine, problemChips } from './loop-marks-view.ts';
import { SPOT_CSS } from './style.ts';

// The tours map's module (#338): read as text, as the Worker serves it.

describe('the tours map’s script', () => {
  it('is served from the app’s own address and compiles as a script body', () => {
    expect(TOURS_MAP_PATH).toBe('/app/tours-map.js');
    expect(() => new Function(TOURS_MAP_SCRIPT)).not.toThrow();
  });

  it('carries the tested steps for a picked loop as their own source', () => {
    for (const fn of [descentPieces, faceLines, loopFilter, climbShown, loopTitle, exportTitle, pinGroups, viewFor]) expect(TOURS_MAP_SCRIPT, fn.name).toContain(`const ${fn.name} = ${String(fn)};`);
  });

  it('carries the GPX and profile steps as their own source, which stand alone (#339)', () => {
    for (const fn of [tourGpx, tourProfile, profileLabels]) {
      expect(TOURS_MAP_SCRIPT, fn.name).toContain(`const ${fn.name} = ${String(fn)};`);
      const source = String(fn);
      expect(source, fn.name).not.toMatch(/\b(const|let|var)\s+\w+\s*=\s*(async\s*)?(function\b|\([^()]*\)\s*=>|\w+\s*=>)/);
      expect(source.slice(source.indexOf('{')), fn.name).not.toMatch(/\bfunction\s+\w+\s*\(/);
    }
  });

  it('gives a picked loop a GPX download from the loaded file by a Blob, and a profile drawn as SVG elements with the day’s level (#339)', () => {
    expect(TOURS_MAP_SCRIPT).toContain('new Blob([tourGpx(partsOf(p.loop), meta)], { type: "application/gpx+xml" })');
    expect(TOURS_MAP_SCRIPT).toContain('URL.createObjectURL(');
    expect(TOURS_MAP_SCRIPT).toContain('URL.revokeObjectURL(url)');
    expect(TOURS_MAP_SCRIPT).toContain('download: name');
    expect(TOURS_MAP_SCRIPT).toContain('tourProfile(partsOf(p.loop), config.steep,');
    expect(TOURS_MAP_SCRIPT).toContain('document.createElementNS(SVG, tag)');
    // the level beside the bands is the legend's own, stale marking included, one builder for the facts and the key
    expect(TOURS_MAP_SCRIPT).toContain('const levelNodes = () => avalanche(p.avalanche || null);');
    expect(TOURS_MAP_SCRIPT).toContain('node("div", { class: "tpkey" }, [...key, node("span", { class: "tlevel" }, levelNodes())])');
    expect(TOURS_MAP_SCRIPT).toContain('...takeAlong(f, p, levelNodes)');
    // the steep bands' colours are the config's, and the way up is the dashed one
    expect(TOURS_MAP_SCRIPT).toContain('config.steep.find((k) => k[0] === s.deg)');
    expect(TOURS_MAP_SCRIPT).toContain('"stroke-dasharray": "5 3"');
    expect(toursMapConfig('praded', null).steep).toEqual(TOURS_MAP.steep.classes);
    expect(TOURS_MAP_SCRIPT).toContain('const UP = "loop-up";');
    expect(TOURS_MAP_SCRIPT).toContain('const OUT = "loop-out";');
  });

  it('shows the key row only for a profile with steep bands, with only the classes drawn, the level beside them (#437)', () => {
    expect(TOURS_MAP_SCRIPT).toContain('config.steep.filter((c) => data.steep.some((s) => s.deg === c[0])).map((c) => {');
    expect(TOURS_MAP_SCRIPT).toContain('...(key.length ? [node("div", { class: "tpkey" }, [...key, node("span", { class: "tlevel" }, levelNodes())])] : []),');
    // the key row no longer holds the watch link or the button
    expect(TOURS_MAP_SCRIPT).not.toContain('[...key, node("span", { class: "tlevel" }, levelNodes()), node("a"');
  });

  it('puts the watch beside the GPX button in one row, as a round icon-only link with its accessible label (#437)', () => {
    expect(TOURS_MAP_SCRIPT).toContain('node("a", { class: "twatch", href: WATCH, target: "_blank", rel: "noopener", "aria-label": "How to get it on your watch", title: "How to get it on your watch" }, [icon("watch")])');
    expect(TOURS_MAP_SCRIPT).toContain('node("div", { class: "tgpxrow" }, [button, watch, ...markButtons(f)]),');
    expect(TOURS_MAP_SCRIPT).not.toContain('to your watch"]');
  });

  it('writes the profile’s heights from profileLabels: start, top and the end where it differs, no lowest/highest scale (#437)', () => {
    expect(TOURS_MAP_SCRIPT).toContain(`const profileLabels = ${String(profileLabels)};`);
    expect(TOURS_MAP_SCRIPT).toContain('const labels = profileLabels(pts, PROFILE, 11);');
    expect(TOURS_MAP_SCRIPT).toContain('[labels.start, labels.top, labels.end].filter((l) => l)');
    expect(TOURS_MAP_SCRIPT).not.toContain('tpscale');
  });

  it('links the watch icon to the tours guide’s GPX section, which has that heading and the steps (#339)', () => {
    expect(WATCH_HELP).toBe('https://github.com/adamchrabaszcz/powdog/blob/main/docs/tours.md#taking-a-tour-along-gpx');
    expect(TOURS_MAP_SCRIPT).toContain(`const WATCH = ${JSON.stringify(WATCH_HELP)};`);
    // GitHub's slug of the heading is the anchor: lower case, punctuation gone, spaces dashes
    const base64 = readFileSync(new URL('../../docs/tours.md', import.meta.url)).toString('base64');
    const guide = new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));
    const heading = /^#+ (.+)$/m.exec(guide.slice(guide.indexOf('### Taking a tour along')))![1]!;
    expect(heading.toLowerCase().replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-')).toBe(WATCH_HELP.split('#')[1]);
    for (const step of ['Files', 'Garmin Connect', 'Send to device', 'Navigation', 'Courses', 'connect.garmin.com', 'Training & Planning', 'Import', 'GARMIN/NewFiles']) expect(guide, step).toContain(step);
  });

  it('writes a loop’s ↑ in the list and the details only as climbShown allows: none for a lift loop’s stub hike', () => {
    expect(TOURS_MAP_SCRIPT.match(/const climb = climbShown\(p\.mode, p\.gainM, config\.liftHikeMinM\);/g)).toHaveLength(2);
    expect(TOURS_MAP_SCRIPT).toContain('...(climb === null ? [] : [line("Climb", ["↑ " + climb + " m"])]),');
    expect(TOURS_MAP_SCRIPT).toContain('...(climb === null ? [] : [node("span", { class: "tfig", "aria-label": "climb " + climb + " m" }, ["↑" + climb])]),');
    expect(TOURS_MAP_SCRIPT).not.toContain('p.gainM + " m"');
  });

  it('titles a loop by its name and its top’s height, or as before for a file without names (#384)', () => {
    expect(loopTitle({ name: 'Example Peak N', top: { name: 'Example Peak', ele: 1362 } })).toBe('Example Peak N 1362 m');
    expect(loopTitle({ name: 'top of Example Chair S 2', top: { name: 'top of Example Chair', ele: 1180 } })).toBe('top of Example Chair S 2 1180 m');
    // with a bottom (#426): still the top's height after it
    expect(loopTitle({ name: 'Example Peak – Example Village W', top: { name: 'Example Peak', ele: 1362 } })).toBe('Example Peak – Example Village W 1362 m');
    expect(loopTitle({ name: '1362 m – Example Village W', top: { name: null, ele: 1362 } })).toBe('1362 m – Example Village W');
    // no place near the top: the name is its height already, not said twice
    expect(loopTitle({ name: '1362 m N', top: { name: null, ele: 1362 } })).toBe('1362 m N');
    // a file built before names
    expect(loopTitle({ top: { name: 'Example Peak', ele: 1362 } })).toBe('Example Peak 1362 m');
    expect(loopTitle({ top: { name: null, ele: 1362 } })).toBe('Unnamed top 1362 m');
  });

  it('names a GPX file and its track with the loop’s mode, so a split and a lift loop of one name don’t collide (#457)', () => {
    const peak = { name: 'Example Peak W 1', top: { name: 'Example Peak', ele: 1362 } };
    expect(exportTitle({ ...peak, mode: 'split' })).toBe('Example Peak W 1 1362 m (split)');
    expect(exportTitle({ ...peak, mode: 'lift' })).toBe('Example Peak W 1 1362 m (lift)');
    expect(exportTitle(peak)).toBe('Example Peak W 1 1362 m');
    // the download's file name is made from it, and so is the track's name in the file
    expect(TOURS_MAP_SCRIPT).toContain('title: exportTitle(p),');
    expect(TOURS_MAP_SCRIPT).toContain('const slug = exportTitle(p).normalize(');
  });

  it('makes the view from the base and the 3D toggle, each keeping the other (#380)', () => {
    expect(TOURS_MAP_SCRIPT).toContain('setView(viewFor(base, three));');
    expect(TOURS_MAP_SCRIPT).toContain('chooseView(b.getAttribute("data-base"), state.three)');
    expect(TOURS_MAP_SCRIPT).toContain('chooseView(state.base, !state.three)');
  });

  it('keeps the map where it is on a view switch: only the tilt changes, and a new style’s own start is undone (#434)', () => {
    const set = TOURS_MAP_SCRIPT.slice(TOURS_MAP_SCRIPT.indexOf('function setView(v) {'), TOURS_MAP_SCRIPT.indexOf('function chooseView('));
    // no framing, no flying, no bearing set, no camera() in a view switch
    expect(set).not.toMatch(/camera\(\)|fitBounds|flyTo|cameraForBounds|facing\(/);
    expect(set).toContain('config.terrain.pitchLoop : config.terrain.pitchNone) : 0');
    expect(set).toContain('state.map.jumpTo({ center: keep.center, zoom: keep.zoom, bearing: keep.bearing });');
    expect(set).toContain('state.map.easeTo({ pitch: keep.pitch })');
    // a style switch saves the camera first, and style.load puts it back instead of framing; opening still frames
    expect(set.indexOf('state.saved = keep;')).toBeLessThan(set.indexOf('state.map.setStyle('));
    expect(TOURS_MAP_SCRIPT).toContain('if (state.saved) {\n        map.jumpTo(state.saved);\n        state.saved = null;\n      } else camera();');
  });

  it('saves the tilt a 3D switch is still easing to, not a halfway angle (#434 review)', () => {
    const set = TOURS_MAP_SCRIPT.slice(TOURS_MAP_SCRIPT.indexOf('function setView(v) {'), TOURS_MAP_SCRIPT.indexOf('function chooseView('));
    expect(set.indexOf('state.tilt = keep.pitch;')).toBeLessThan(set.indexOf('state.map.easeTo({ pitch: keep.pitch })'));
    expect(TOURS_MAP_SCRIPT).toContain('pitch: state.tilt !== null ? state.tilt : state.map.getPitch(),');
    // the ease's end (or a drag stopping it) hands the pitch back to the map
    expect(TOURS_MAP_SCRIPT).toContain('map.on("moveend", () => {\n      state.tilt = null;\n    });');
  });

  it('calls only methods the bundled MapLibre has: a missing one breaks every view switch after it (isEasing, #434)', () => {
    const lib = readFileSync(new URL('../../docs/vendor/maplibre-gl/maplibre-gl.mjs', import.meta.url), 'utf8');
    const called = new Set([...TOURS_MAP_SCRIPT.matchAll(/\b(?:state\.map|map)\.([a-zA-Z]+)\(/g)].map((m) => m[1]!));
    expect(called.size).toBeGreaterThan(10);
    for (const name of called) expect(lib, name).toMatch(new RegExp(`\\b${name}\\(`));
  });

  it('still frames the opening and a picked loop, facing its descent from below in 3D (#434)', () => {
    const show = TOURS_MAP_SCRIPT.slice(TOURS_MAP_SCRIPT.indexOf('function show() {'), TOURS_MAP_SCRIPT.indexOf('function pick(n) {'));
    expect(show).toContain('camera();');
    expect(TOURS_MAP_SCRIPT).toContain('const bearing = view.terrain && f ? facing(f.geometry.coordinates) : 0;');
    expect(TOURS_MAP_SCRIPT).toContain('map = new gl.Map(Object.assign({ container: part("map"), style: config.views.simple.style, maxPitch: config.terrain.maxPitch, attributionControl: false }, box ? { bounds: box');
  });

  it('uses the one title in the list’s rows (the chooser’s too) and the details’ head', () => {
    expect(TOURS_MAP_SCRIPT).toContain('node("span", { class: "tname" }, [loopTitle(p)]),');
    expect(TOURS_MAP_SCRIPT).toContain('node("div", { class: "thead" }, [icon(p.mode), node("b", {}, [loopTitle(p)]), close])');
    expect(TOURS_MAP_SCRIPT).not.toContain('topName');
  });

  it('cuts a long name on one line with an ellipsis in the rows, and shows it whole in the details (#426)', () => {
    const rule = (sel: string) => SPOT_CSS.match(new RegExp(`(?:^|\\n)${sel.replace('.', '\\.')}\\{([^}]*)\\}`))?.[1] ?? '';
    expect(rule('.tname')).toMatch(/white-space:nowrap/);
    expect(rule('.tname')).toMatch(/overflow:hidden/);
    expect(rule('.tname')).toMatch(/text-overflow:ellipsis/);
    expect(rule('.thead b')).not.toMatch(/ellipsis|nowrap/);
  });

  it('loads MapLibre and its stylesheet only on the tap, from the embedded addresses: no script host, no other fetch than the file and the marks', () => {
    // The module from the config (MAPLIBRE: our copy), imported when the file has come; nothing at the top.
    expect(TOURS_MAP_SCRIPT).toContain('import(config.maplibre.module)');
    expect(TOURS_MAP_SCRIPT).toContain('node("link", { rel: "stylesheet", href: config.maplibre.css }, [])');
    expect(TOURS_MAP_SCRIPT).not.toMatch(/^import /m);
    // the file, the spot's marks read once (#365), and a mark set or undone: our own addresses only
    expect(TOURS_MAP_SCRIPT.match(/fetch\(/g)).toHaveLength(3);
    expect(TOURS_MAP_SCRIPT).toContain('fetch(config.url, { credentials: "same-origin" })');
    expect(TOURS_MAP_SCRIPT).toContain('fetch(config.marks.read, { credentials: "same-origin" })');
    expect(TOURS_MAP_SCRIPT).toContain('fetch(config.marks.url, { method: method, headers: { "content-type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" })');
    expect(toursMapConfig('praded', null).marks).toMatchObject({ spot: 'praded', read: '/api/me/loop-marks?spot=praded', url: '/api/me/loop-marks' });
    expect(TOURS_MAP_SCRIPT).not.toMatch(/https:\/\/(?!www\.avalanches\.org\/|github\.com\/adamchrabaszcz\/powdog\/blob\/main\/docs\/tours\.md#)/);
    expect(MAPLIBRE.module.startsWith('/vendor/')).toBe(true);
    expect(TOURS_MAP_SCRIPT.indexOf('drawMap();')).toBeGreaterThan(TOURS_MAP_SCRIPT.indexOf('opener.addEventListener('));
  });

  it('adds our layers at every style.load, never at load, and replaces the style whole on a view switch', () => {
    expect(TOURS_MAP_SCRIPT).toContain('map.on("style.load", () => {');
    expect(TOURS_MAP_SCRIPT).not.toMatch(/\.on\("load"/);
    expect(TOURS_MAP_SCRIPT).toContain('state.map.setStyle(config.views[v].style, { diff: false });');
  });

  it('shows the map’s credits compact on every width, open as the map appears, folded after the setting’s delay', () => {
    expect(TOURS_MAP.creditsOpenMs).toBe(5000);
    expect(toursMapConfig('praded', null).creditsOpenMs).toBe(TOURS_MAP.creditsOpenMs);
    expect(TOURS_MAP_SCRIPT).toContain('attributionControl: false');
    expect(TOURS_MAP_SCRIPT).toContain('map.addControl(new gl.AttributionControl({ compact: true }), "bottom-right");');
    expect(TOURS_MAP_SCRIPT).toContain('if (box) box.classList.remove("maplibregl-compact-show");\n    }, config.creditsOpenMs);');
  });

  it('says so for a spot without a file, a failed file, no WebGL, a map that didn’t load and a base map that failed', () => {
    for (const words of [
      'No tours map for this spot yet.',
      'Tours map unavailable right now.',
      "This browser can't draw the map: the loops are listed below.",
      "The map didn't load: the loops are listed below.",
      "The base map didn't load: the lines are on a plain background.",
    ])
      expect(TOURS_MAP_SCRIPT).toContain(JSON.stringify(words));
    expect(TOURS_MAP_SCRIPT).toContain('if (res.status === 404) throw new Error(NO_FILE);');
    expect(TOURS_MAP_SCRIPT).toContain('map.setStyle(config.blank, { diff: false });');
  });

  it('shows a loop’s avalanche level only for the spot’s own region, from the page’s template; another region by its name and a link', () => {
    expect(TOURS_MAP_SCRIPT).toContain('if (sameRegion(region, config.avalanche)) return [card.querySelector("template[data-tours-level]").content.cloneNode(true)];');
    expect(TOURS_MAP_SCRIPT).toContain('return [region.region + " ", node("a", { href: BULLETINS, target: "_blank", rel: "noopener" }, ["bulletin ↗"])];');
  });

  it('gives the legend the picked loop’s region with the same builder as its details, and the spot’s level back when cleared', () => {
    // avalanche(): the spot's region gets the page's level template, another region its name and a bulletin link.
    expect(TOURS_MAP_SCRIPT).toContain('if (level) level.replaceChildren(...avalanche(f ? f.properties.avalanche || null : config.avalanche));');
    expect(TOURS_MAP_SCRIPT).toContain('const level = card.querySelector(".tlegend .tlevel");');
    // Every pick, and clearing it (pick(null)), runs it after the details.
    expect(TOURS_MAP_SCRIPT).toContain('    details(f);\n    legendLevel(f);\n');
    expect(TOURS_MAP_SCRIPT.match(/avalanche\(/g)!.length).toBe(3);
  });

  it('picks a single-loop pin’s loop when it is tapped, and opens the chooser for a pin with several (#369, #383)', () => {
    expect(toursMapConfig('praded', null).baseLayer).toBe('pd-base');
    expect(toursMapConfig('praded', null).pinSource).toBe('pd-pins');
    expect(TOURS_MAP_SCRIPT).toContain('map.on("click", config.baseLayer, (e) => {');
    expect(TOURS_MAP_SCRIPT).toContain('const g = state.groups.find((x) => x.loops[0] === id);');
    expect(TOURS_MAP_SCRIPT).toContain('if (g.loops.length === 1) pick(g.loops[0]);\n      else choose(g);');
    // the old pick of the busiest loop of a base is gone
    expect(TOURS_MAP_SCRIPT).not.toContain('own[0]');
    expect(TOURS_MAP_SCRIPT).not.toContain('l.properties.base === id');
  });

  it('fills the pins from pinGroups, at every style load, and keeps the choosing across a view switch', () => {
    expect(TOURS_MAP_SCRIPT).toContain('state.groups = pinGroups(state.file.features, config.names.base, config.names.main);');
    expect(TOURS_MAP_SCRIPT).toContain('id === config.pinSource ? state.pinData : id === config.veil ? state.veil : null');
    // refresh() reads the choosing as it reads the pick, and the camera fits what is shown
    expect(TOURS_MAP_SCRIPT).toContain('loopFilter(l.spec.filter, l.loopKey, state.picked !== null ? state.picked : state.choosing)');
    expect(TOURS_MAP_SCRIPT).toContain('shown.indexOf(x.properties.loop) >= 0');
  });

  it('fades the model’s edge from the loaded file’s box, at every style load; none without a box (#346)', () => {
    const config = toursMapConfig('praded', null);
    expect(config.veil).toBe('pd-veil');
    expect(config.sources['pd-veil']).toEqual({ type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    expect(config.edge).toEqual({ insetM: TOURS_MAP.edge.insetM, opacity: TOURS_MAP.edge.opacity });
    expect(TOURS_MAP_SCRIPT).toContain(`const edgeVeil = ${String(edgeVeil)};`);
    expect(TOURS_MAP_SCRIPT).toContain('state.veil = edgeVeil(file.meta && file.meta.box, config.edge.insetM, config.edge.opacity);');
    // before a file is loaded, and for one without a box, the veil's data is empty
    expect(TOURS_MAP_SCRIPT).toContain('veil: EMPTY,');
  });

  it('builds the chooser from the list’s own row(), with the pin’s icon, name and number, and a × to show all loops', () => {
    expect(TOURS_MAP_SCRIPT.match(/function row\(f\)/g)).toHaveLength(1);
    expect(TOURS_MAP_SCRIPT).toContain('node("ul", { class: "tloops" }, own.map(row)),');
    expect(TOURS_MAP_SCRIPT).toContain('own.length + " loops"');
    expect(TOURS_MAP_SCRIPT).toContain('const close = node("button", { type: "button", class: "tclose", "aria-label": "Show all loops" }, ["×"]);\n    close.addEventListener("click", () => pick(null));');
    // a pick (from a row, the list or another pin) replaces the chooser; choosing is left only by a pick
    expect(TOURS_MAP_SCRIPT).toContain('state.picked = n;\n    state.choosing = null;');
    expect(TOURS_MAP_SCRIPT).toContain('state.choosing = g.loops;');
  });

  it('closes the chooser with Escape, back to all loops', () => {
    expect(TOURS_MAP_SCRIPT).toContain('document.addEventListener("keydown", (e) => {\n    if (e.key === "Escape" && state.choosing) pick(null);');
  });

  describe('loop marks (#365, ADR 0026)', () => {
    const fn = (name: string, next: string) => TOURS_MAP_SCRIPT.slice(TOURS_MAP_SCRIPT.indexOf(`function ${name}(`), TOURS_MAP_SCRIPT.indexOf(next));

    it('carries the marks’ steps as their own source, which stand alone', () => {
      for (const step of [markLine, modelledLine, loopMarksOf, problemChips]) {
        expect(TOURS_MAP_SCRIPT, step.name).toContain(`const ${step.name} = ${String(step)};`);
        const source = String(step);
        expect(source, step.name).not.toMatch(/\b(const|let|var)\s+\w+\s*=\s*(async\s*)?(function\b|\([^()]*\)\s*=>|\w+\s*=>)/);
        expect(source.slice(source.indexOf('{')), step.name).not.toMatch(/\bfunction\s+\w+\s*\(/);
      }
    });

    it('reads the spot’s marks once the file is in, and shows nothing when they don’t come (signed out, failed)', () => {
      expect(TOURS_MAP_SCRIPT.indexOf('loadMarks();')).toBeGreaterThan(TOURS_MAP_SCRIPT.indexOf('state.file = file;'));
      expect(TOURS_MAP_SCRIPT).toContain('marks: null, reporting: false, confirming: false };');
      const load = fn('loadMarks', 'function markChips(');
      expect(load).toContain('if (!res.ok || !(res.headers.get("content-type") || "").startsWith("application/json")) throw new Error(NOT_SAVED);');
      // a failure leaves state.marks null, and says nothing
      expect(load).toContain('        () => {},\n');
      expect(load).not.toContain('say(');
      // no marks: no chips, no buttons, no report
      expect(TOURS_MAP_SCRIPT).toContain('const marksFor = (p) => (p.name ? loopMarksOf(state.marks, p.mode, p.name) : null);');
      expect(fn('markChips', 'function markButtons(')).toContain('if (!m) return [];');
      expect(fn('markButtons', 'function reportBox(')).toContain('if (!m) return [];');
      expect(fn('reportBox', 'function details(')).toContain('if (!m || !state.reporting) return [];');
    });

    it('puts ✓ and ⚑ beside the GPX in the details’ row only, round and icon-only with their labels', () => {
      expect(TOURS_MAP_SCRIPT).toContain('node("div", { class: "tgpxrow" }, [button, watch, ...markButtons(f)]),');
      const buttons = fn('markButtons', 'function confirmBox(');
      // marked, ✓ is an undo: aria-expanded only while it opens the confirm step
      expect(buttons).toContain('Object.assign({ type: "button", class: "tmark", "aria-pressed": String(!!m.mine.ridden) }, m.mine.ridden ? {} : { "aria-expanded": String(state.confirming) }, { "aria-label": "Ridden it", title: "Ridden it" });');
      expect(buttons).toContain('node("button", rideAttrs, [icon("tick")])');
      expect(buttons).toContain('"aria-label": "Report a problem", title: "Report a problem" }, [icon("flag")])');
      // ✓ undoes at once, but setting one only opens the confirm step: a mis-tap sends nothing
      expect(buttons).toContain('if (m.mine.ridden) return sendMark("DELETE", Object.assign({ kind: "ridden" }, at), f, ridden);\n      state.confirming = !state.confirming;');
      expect(buttons).not.toContain('sendMark("PUT", Object.assign({ kind: "ridden", line: line() }, at), f)');
      expect(buttons).toContain('const line = () => markLine(f.geometry.coordinates, config.marks.toleranceM, config.marks.maxPoints);');
      expect(buttons).toContain('if (m.mine.ridden) {\n      const when = node("input", { type: "month", max: thisMonth(),');
      // ⚑ closes the confirm step, and ✓ the report: one open at a time
      expect(buttons).toContain('state.reporting = !state.reporting;\n      state.confirming = false;');
      expect(buttons).toContain('state.confirming = !state.confirming;\n      state.reporting = false;');
      // not in the list's rows
      expect(fn('row', 'function places(')).not.toMatch(/mark/i);
    });

    it('sets ridden only from the confirm step’s Yes, with the descent and the month if given; Cancel sends nothing', () => {
      expect(TOURS_MAP_SCRIPT).toContain('node("div", { class: "tgpxrow" }, [button, watch, ...markButtons(f)]),\n      ...confirmBox(f),\n      ...reportBox(f),');
      const confirm = fn('confirmBox', 'function reportBox(');
      expect(confirm).toContain('if (!m || !state.confirming || m.mine.ridden) return [];');
      expect(confirm).toContain('node("b", {}, ["Ridden this loop?"])');
      expect(confirm).toContain('sendMark("PUT", Object.assign({ kind: "ridden", line: markLine(f.geometry.coordinates, config.marks.toleranceM, config.marks.maxPoints) }, at, when.value ? { month: when.value } : {}), f, yes)');
      expect(confirm).toContain('node("input", { type: "month", max: thisMonth(),');
      const cancel = confirm.slice(confirm.indexOf('const cancel'), confirm.indexOf('return [node('));
      expect(cancel).toContain('state.confirming = false;');
      expect(cancel).not.toContain('sendMark');
      // a mark saved, or a new pick, closes it
      expect(fn('sendMark', 'function loadMarks(')).toContain('if (body.kind === "ridden") state.confirming = false;');
      expect(TOURS_MAP_SCRIPT).toContain('state.reporting = false;\n    state.confirming = false;\n    const f = n === null');
    });

    it('offers the fixed reasons as chips, an optional note and Send, and Undo for a problem sent', () => {
      const report = fn('reportBox', 'function details(');
      expect(report).toContain('config.marks.reasons.map((r) => {');
      expect(report).toContain('node("textarea", { rows: "2", maxlength: String(config.marks.noteMax),');
      expect(report).toContain('if (!reason) return say(PICK_REASON);');
      expect(report).toContain('sendMark("PUT", Object.assign({ kind: "problem", reason: reason, line: markLine(');
      expect(report).toContain('note.value.trim() ? { note: note.value } : {}');
      expect(report).toContain('if (m.mine.problem) {');
      expect(report).toContain('sendMark("DELETE", Object.assign({ kind: "problem" }, at), f)');
      expect(report).not.toContain('month');
    });

    it('shows everyone’s ✓ and ⚑ counts under the title, never among the facts beside the avalanche level', () => {
      const details = fn('details', 'function row(');
      expect(details).toContain('node("div", { class: "thead" }, [icon(p.mode), node("b", {}, [loopTitle(p)]), close]),\n      ...markChips(m),\n      node("dl", { class: "tfacts" }, facts),');
      const facts = details.slice(details.indexOf('const facts = ['), details.indexOf('const m = marksFor(p);'));
      expect(facts).toContain('line("Avalanche", levelNodes())');
      expect(facts).not.toMatch(/✓|mark/i);
      const chips = fn('markChips', 'function markButtons(');
      expect(chips).toContain('(c.danger ? "⚠ " : "⚑ ") + c.n + " " + c.label');
      expect(chips).toContain('class: "tmchip" + (c.danger ? " danger" : "")');
      expect(chips).toContain('if (m.ridden > 0) chips.unshift(node("span", { class: "tmchip" }, ["✓ " + m.ridden]));');
    });

    it('says how many rode it in the footer only when someone did, from modelledLine', () => {
      expect(TOURS_MAP_SCRIPT).toContain('node("p", { class: "muted" }, [modelledLine(config.modelled, m ? m.ridden : 0)]),');
      expect(TOURS_MAP_SCRIPT).not.toContain('[config.modelled]');
    });

    it('turns the tapped button off until the answer, so a double tap sends once; a refusal turns it back on', () => {
      const send = fn('sendMark', 'function loadMarks(');
      expect(send).toContain('function sendMark(method, body, f, button) {');
      expect(send).toContain('if (button) button.disabled = true;');
      expect(send).toContain('const failed = (words) => {\n      if (button) button.disabled = false;\n      say(words);\n    };');
      expect(send).toContain('.catch(() => failed(NOT_SAVED));');
      expect(fn('reportBox', 'function details(')).toContain('note.value.trim() ? { note: note.value } : {}), f, send);');
    });

    it('offers months up to this one on the phone’s own clock, not UTC’s', () => {
      expect(TOURS_MAP_SCRIPT).toContain('const thisMonth = () => {\n  const d = new Date();\n  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");\n};');
      expect(TOURS_MAP_SCRIPT).not.toContain('toISOString().slice(0, 7)');
    });

    it('redraws the picked loop from the answer, and says a refusal in the Worker’s own words', () => {
      const send = fn('sendMark', 'function loadMarks(');
      expect(send).toContain('if (!res.ok) return failed(answer.error ? "Not saved: " + answer.error : NOT_SAVED);');
      expect(send).toContain('state.marks = answer;');
      expect(send).toContain('if (state.picked === f.properties.loop) details(f);');
      // a new pick closes the report
      expect(TOURS_MAP_SCRIPT).toContain('state.picked = n;\n    state.choosing = null;\n    state.reporting = false;');
    });
  });

  it('builds its markup as elements: no HTML written as text, nothing logged', () => {
    for (const gone of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'console', 'eval(']) expect(TOURS_MAP_SCRIPT, gone).not.toContain(gone);
  });
});
