// Model coverage (#98): what a model doesn't cover is known, not a fault. A regional model has no data
// outside its area, and every model only reaches so far back and ahead. Those gaps are recorded once as
// coverage, grouped and explained, so the data problems list keeps only what's really wrong.
// Plain TypeScript, no I/O.

import { MODEL_LABELS, type Model, type Variable } from './open-meteo.ts';

type Values = (number | null)[];

/** One spot's coverage by one model: none at all (outside its area), or data only between two hours. */
export type Coverage =
  | { spotId: string; model: Model; kind: 'area' }
  | { spotId: string; model: Model; kind: 'range'; from: string; to: string };

/**
 * Whether one model's gaps at one spot are coverage. `area`: every variable is absent or empty. `range`:
 * every variable has data in one unbroken stretch, the same for all, with gaps only before and after it.
 * Anything else (a gap in the middle, some variables missing, stretches that differ) is a real problem:
 * null. `values` has null for an absent variable.
 */
export function modelCoverage(spotId: string, model: Model, byVar: Partial<Record<Variable, Values | null>>, times: string[]): Coverage | null {
  const columns = Object.values(byVar);
  if (columns.length === 0) return null;
  if (columns.every((v) => v === null || v.every((x) => x === null))) return { spotId, model, kind: 'area' };
  let span: [number, number] | null = null;
  for (const v of columns) {
    if (v === null) return null;
    const first = v.findIndex((x) => x !== null);
    const last = v.length - 1 - [...v].reverse().findIndex((x) => x !== null);
    if (first === -1 || v.slice(first, last + 1).some((x) => x === null)) return null;
    if (span && (span[0] !== first || span[1] !== last)) return null;
    span = [first, last];
  }
  if (!span || (span[0] === 0 && span[1] === times.length - 1)) return null; // no gap: nothing to say
  return { spotId, model, kind: 'range', from: times[span[0]]!, to: times[span[1]]! };
}

/** "Sun 5 Oct 09:00" in a time zone. */
const when = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone })
    .format(new Date(iso))
    .replace(',', '');

const place = (timeZone: string) => timeZone.split('/').pop()!.replace(/_/g, ' ');

/**
 * One line per known gap: a model that doesn't cover some spots (named), or a model's range shared by
 * several spots (counted). Each says what's used instead. Times in `timeZone` (shown Europe/Warsaw).
 */
export function coverageLines(coverage: Coverage[], names: Record<string, string>, timeZone: string): string[] {
  const groups = new Map<string, { first: Coverage; spots: string[] }>();
  for (const c of coverage) {
    const key = c.kind === 'area' ? `${c.model}|area` : `${c.model}|range|${c.from}|${c.to}`;
    const group = groups.get(key) ?? { first: c, spots: [] };
    group.spots.push(names[c.spotId] ?? c.spotId);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ first: c, spots }) => {
    const model = MODEL_LABELS[c.model];
    if (c.kind === 'area') return `${model} doesn't cover ${spots.join(', ')} (outside its area); the other models are used there`;
    const count = spots.length === 1 ? spots[0] : `${spots.length} spots`;
    return `${model} has data from ${when(c.from, timeZone)} to ${when(c.to, timeZone)} (${place(timeZone)} time) for ${count}; outside that the other models are used`;
  });
}
