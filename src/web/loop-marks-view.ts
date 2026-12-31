// Marks on a tours loop in the map (#365, ADR 0026): what the map script needs to show and send them, and the pure
// steps it runs: the descent it sends, the footer under a loop's details, the loop's counts and the user's own marks,
// and its problem chips. Plain TypeScript, no I/O: the page embeds `loopMarksConfig` in the map's config, and the
// script (`tours-map-script.ts`) carries the steps' own source, so they are tested here and run there unchanged.

import { DANGEROUS, LOOP_MARK_MAX, LOOP_PROBLEMS } from '../core/loop-marks.ts';

/** Where the map reads and sends a spot's marks: `?spot=<id>` to read, a JSON body to set (PUT) or undo (DELETE). */
export const LOOP_MARKS_URL = '/api/me/loop-marks';

/**
 * A spot's map's marks settings: the spot, where its marks are read and sent, the reasons (id and words), which is
 * shown as danger, and the sizes core checks.
 */
export function loopMarksConfig(spotId: string) {
  return {
    spot: spotId,
    read: `${LOOP_MARKS_URL}?spot=${encodeURIComponent(spotId)}`,
    url: LOOP_MARKS_URL,
    reasons: LOOP_PROBLEMS.map((p) => [p.id, p.label] as [string, string]),
    dangerous: DANGEROUS,
    noteMax: LOOP_MARK_MAX.note,
    toleranceM: LOOP_MARK_MAX.toleranceM,
    maxPoints: LOOP_MARK_MAX.points,
  };
}

// The steps below run in the browser as their own source (`String(fn)`, tours-map-script.ts): each stands alone, with
// no helper outside it and no function defined inside it (the Worker's bundler would wrap one in a helper the browser
// hasn't got).

/**
 * A loop's descent as a mark sends it: [lon, lat] only, simplified to `tolM` metres (Douglas-Peucker on a flat
 * projection at its first point), the tolerance doubled until at most `maxPoints` are left, each rounded to 5 decimals,
 * a point the same as the one before dropped; at least its two ends. Fewer than two points: none.
 */
export function markLine(coords: number[][], tolM: number, maxPoints: number): number[][] {
  const out: number[][] = [];
  if (coords.length < 2) return out;
  const mx = 111320 * Math.cos((coords[0]![1]! * Math.PI) / 180);
  const my = 110540;
  let tol = tolM;
  let kept: number[] = [];
  for (;;) {
    const keep = new Uint8Array(coords.length);
    keep[0] = 1;
    keep[coords.length - 1] = 1;
    const stack = [[0, coords.length - 1]];
    while (stack.length) {
      const span = stack.pop()!;
      const a = span[0]!;
      const b = span[1]!;
      const ax = coords[a]![0]! * mx;
      const ay = coords[a]![1]! * my;
      const dx = coords[b]![0]! * mx - ax;
      const dy = coords[b]![1]! * my - ay;
      const len2 = dx * dx + dy * dy;
      let max = 0;
      let at = -1;
      for (let k = a + 1; k < b; k++) {
        const px = coords[k]![0]! * mx - ax;
        const py = coords[k]![1]! * my - ay;
        const t = len2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / len2)) : 0;
        const d = Math.hypot(px - t * dx, py - t * dy);
        if (d > max) {
          max = d;
          at = k;
        }
      }
      if (at >= 0 && max > tol) {
        keep[at] = 1;
        stack.push([a, at], [at, b]);
      }
    }
    kept = [];
    for (let k = 0; k < coords.length; k++) if (keep[k]) kept.push(k);
    if (kept.length <= Math.max(2, maxPoints)) break;
    tol *= 2;
  }
  for (const k of kept) {
    const p = [Math.round(coords[k]![0]! * 1e5) / 1e5, Math.round(coords[k]![1]! * 1e5) / 1e5];
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  if (out.length < 2) out.push([Math.round(coords[coords.length - 1]![0]! * 1e5) / 1e5, Math.round(coords[coords.length - 1]![1]! * 1e5) / 1e5]);
  return out;
}

/**
 * The line under a loop's details: the map's own words ("modelled from terrain, 30 m · not a ridden track"), or, once
 * someone rode it, its first part and how many, never as a sign of safety: "… · ✓ 3 ridden it, not a sign it’s safe today".
 */
export function modelledLine(modelled: string, ridden: number): string {
  return ridden > 0 ? modelled.split(' · ')[0] + ' · ✓ ' + ridden + ' ridden it, not a sign it’s safe today' : modelled;
}

/**
 * A loop's marks from a spot's answer (`{counts, mine}`, by mode and name): how many rode it, its open problems by
 * reason, and the user's own ridden mark and problem (or null). No answer (signed out, failed): null, so no buttons.
 */
export function loopMarksOf(
  marks: { counts: Record<string, Record<string, { ridden: number; problems: Record<string, number> }>>; mine: { mode: string; loop: string; kind: string; reason: string | null; month: string | null }[] } | null,
  mode: string,
  name: string,
) {
  if (!marks || !marks.counts || !Array.isArray(marks.mine)) return null;
  const byMode = Object.prototype.hasOwnProperty.call(marks.counts, mode) ? marks.counts[mode]! : null;
  const c = byMode && Object.prototype.hasOwnProperty.call(byMode, name) ? byMode[name]! : null;
  let ridden = null;
  let problem = null;
  for (const m of marks.mine) {
    if (m.mode !== mode || m.loop !== name) continue;
    if (m.kind === 'ridden') ridden = m;
    else if (m.kind === 'problem') problem = m;
  }
  return { ridden: c ? c.ridden : 0, problems: c ? c.problems : {}, mine: { ridden, problem } };
}

/**
 * A loop's problem chips: one per reason with open problems, its count and words, the dangerous one first (shown red
 * with ⚠), the rest in the reasons' order.
 */
export function problemChips(problems: Record<string, number>, reasons: [string, string][], dangerous: string) {
  const chips = [];
  for (const r of reasons) {
    const n = Object.prototype.hasOwnProperty.call(problems, r[0]) ? problems[r[0]]! : 0;
    if (n > 0) chips.push({ id: r[0], label: r[1], n, danger: r[0] === dangerous });
  }
  chips.sort((a, b) => Number(b.danger) - Number(a.danger));
  return chips;
}
