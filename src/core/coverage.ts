// Model coverage (#98): what a model doesn't cover is known, not a fault. A regional model has no data
// outside its area, and a short-range one has less past and less forecast. Those gaps are listed per
// model in config/models.json, and only a gap that matches that list is recorded as coverage, once,
// grouped and explained. Anything else (a global model gone, a model missing where it should be, a run
// cut short) stays a data problem. Plain TypeScript, no I/O.

import modelsJson from '../../config/models.json' with { type: 'json' };
import { MODEL_LABELS, type Model, type Variable } from './open-meteo.ts';

type Values = (number | null)[];

/** What a model is expected to miss: spots outside its area, less past than asked for, a shorter forecast. */
export interface ExpectedGap {
  /** Spot ids outside the model's area: no data there is coverage. */
  notAt: string[];
  /**
   * Its data may start later than the past days asked for, by at most this many days (#103 review: a
   * past that shrinks further is a problem, not coverage). Absent: it must start on time.
   */
  pastStartsWithinDays?: number;
  /** Its forecast may end early: the last hour with data is this many hours after the run. */
  forecastEndsHours?: { min: number; max: number };
  /** Variables the model never has, anywhere: their absence is coverage, not a problem. */
  neverHas?: Variable[];
}
export type ExpectedGaps = Partial<Record<Model, ExpectedGap>>;

/** The known gaps per model (config/models.json); a model not listed is expected to have every hour everywhere. */
export const EXPECTED_GAPS = (modelsJson as { expectedGaps: ExpectedGaps }).expectedGaps;

/**
 * One spot's coverage by one model: none at all (outside its area), data only between two hours, or
 * variables the model never has (DMI HARMONIE has no snow depth, #104).
 */
export type Coverage =
  | { spotId: string; model: Model; kind: 'area' }
  | { spotId: string; model: Model; kind: 'range'; from: string; to: string }
  | { spotId: string; model: Model; kind: 'variables'; variables: Variable[] };

/**
 * Whether one model's gaps at one spot are known coverage; null when they're a real problem (or there
 * are none). Only what `expected` lists for the model counts:
 * - `area`: every variable is absent or empty, at a spot listed in `notAt`;
 * - `range`: every variable has the same unbroken stretch, starting late only by `pastStartsWithinDays`, and
 *   ending early only at `forecastEndsHours` after `now` (the run time; without it, an early end is a
 *   problem).
 * A gap in the middle, some variables missing, stretches that differ, or a model the list doesn't name
 * is a problem. `byVar` has null for an absent variable.
 */
export function modelCoverage(
  spotId: string,
  model: Model,
  byVar: Partial<Record<Variable, Values | null>>,
  times: string[],
  opts: { now?: string; expected?: ExpectedGaps } = {},
): Coverage | null {
  const expected = (opts.expected ?? EXPECTED_GAPS)[model];
  const columns = Object.values(byVar);
  if (!expected || columns.length === 0) return null;
  if (columns.every((v) => v === null || v.every((x) => x === null))) {
    return expected.notAt.includes(spotId) ? { spotId, model, kind: 'area' } : null;
  }
  let span: [number, number] | null = null;
  for (const v of columns) {
    if (v === null) return null;
    const first = v.findIndex((x) => x !== null);
    const last = v.length - 1 - [...v].reverse().findIndex((x) => x !== null);
    if (first === -1 || v.slice(first, last + 1).some((x) => x === null)) return null;
    if (span && (span[0] !== first || span[1] !== last)) return null;
    span = [first, last];
  }
  if (!span) return null;
  const [first, last] = span;
  const lateStart = first > 0;
  const earlyEnd = last < times.length - 1;
  if (!lateStart && !earlyEnd) return null; // no gap: nothing to say
  if (lateStart && !startsAsExpected(times[0]!, times[first]!, expected.pastStartsWithinDays)) return null;
  if (earlyEnd && !endsAsExpected(times[last]!, opts.now, expected.forecastEndsHours)) return null;
  return { spotId, model, kind: 'range', from: times[first]!, to: times[last]! };
}

/**
 * All of one model's known gaps at one spot, and which variables they explain (no problem is reported
 * for those): the variables it never has, when they're absent; then `modelCoverage` for the rest.
 */
export function modelGaps(
  spotId: string,
  model: Model,
  byVar: Partial<Record<Variable, Values | null>>,
  times: string[],
  opts: { now?: string; expected?: ExpectedGaps } = {},
): { coverage: Coverage[]; explained: Variable[] } {
  const never = ((opts.expected ?? EXPECTED_GAPS)[model]?.neverHas ?? []).filter((v) => {
    const values = byVar[v];
    return values !== undefined && (values === null || values.every((x) => x === null));
  });
  const rest = Object.fromEntries(Object.entries(byVar).filter(([v]) => !never.includes(v as Variable))) as typeof byVar;
  const main = modelCoverage(spotId, model, rest, times, opts);
  const coverage: Coverage[] = never.length ? [{ spotId, model, kind: 'variables', variables: never }] : [];
  if (main) coverage.push(main);
  return { coverage, explained: [...never, ...(main ? (Object.keys(rest) as Variable[]) : [])] };
}

/** Whether a model's data starts no more than `withinDays` after the first hour asked for. */
function startsAsExpected(asked: string, firstHour: string, withinDays: number | undefined): boolean {
  if (withinDays === undefined) return false;
  return Date.parse(firstHour) - Date.parse(asked) <= withinDays * 86_400_000;
}

/** Whether a forecast's last hour is where the model's forecast normally ends, counted from the run. */
function endsAsExpected(lastHour: string, now: string | undefined, window: ExpectedGap['forecastEndsHours']): boolean {
  if (!window || now === undefined) return false;
  const hours = (Date.parse(lastHour) - Date.parse(now)) / 3_600_000;
  return hours >= window.min && hours <= window.max;
}

/** "Sun 5 Oct 09:00" in a time zone. */
const when = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone })
    .format(new Date(iso))
    .replace(',', '');

const place = (timeZone: string) => timeZone.split('/').pop()!.replace(/_/g, ' ');

/** "snow depth" from `snow_depth`, "wind speed" from `wind_speed_10m`. */
const words = (v: Variable) => v.replace(/_\d+m$/, '').replace(/_/g, ' ');

/** The group a coverage entry is worded with; null for a kind this code doesn't know. */
function groupKey(c: Coverage): string | null {
  if (c.kind === 'area') return `${c.model}|area`;
  if (c.kind === 'range') return `${c.model}|range|${c.from}|${c.to}`;
  if (c.kind === 'variables') return `${c.model}|variables|${c.variables.join(',')}`;
  return null;
}

/**
 * One line per known gap: a model that doesn't cover some spots (named), a model's range or its
 * never-had variables shared by several spots (counted). Each says what's used instead. Times in
 * `timeZone` (shown Europe/Warsaw). A kind this code doesn't know is left out, never guessed: the menu
 * bar renders a newer Worker's view with its own, possibly older, copy of this (#108 review).
 */
export function coverageLines(coverage: Coverage[], names: Record<string, string>, timeZone: string): string[] {
  const groups = new Map<string, { first: Coverage; spots: string[] }>();
  for (const c of coverage) {
    const key = groupKey(c);
    if (key === null) continue;
    const group = groups.get(key) ?? { first: c, spots: [] };
    group.spots.push(names[c.spotId] ?? c.spotId);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ first: c, spots }) => {
    // A model added after this copy was written still gets a name.
    const model = MODEL_LABELS[c.model] ?? c.model;
    const count = spots.length === 1 ? spots[0] : `${spots.length} spots`;
    if (c.kind === 'area') return `${model} doesn't cover ${spots.join(', ')} (outside its area); the other models are used there`;
    if (c.kind === 'variables') return `${model} has no ${c.variables.map(words).join(', ')} (${count}); the other models' are used`;
    return `${model} has data from ${when(c.from, timeZone)} to ${when(c.to, timeZone)} (${place(timeZone)} time) for ${count}; outside that the other models are used`;
  });
}
