// Plan ahead (#6, #142): snow chances 4–15 days out from the ECMWF ensemble's 51 runs, per range. Plain
// TypeScript, no I/O. Each run's snow is ours: precipitation is snow at or below `split.snowBelowC` at
// the summit, in cm by our new-snow density, as the snowpack does. Counting runs gives the chance.

import { localDate } from './labels.ts';
import type { EnsembleQuery, EnsembleSeries } from './open-meteo.ts';
import { localTime } from './scoring/day.ts';
import { DEFAULT_SCORING, type ScoringSettings } from './scoring/settings.ts';
import { freshDensity } from './snowpack/settings.ts';
import type { Spot } from './spots.ts';

/**
 * One batched request for every spot at its top: ECMWF's ensemble (51 runs, 15 days), only what our
 * snow needs. About 51 × 2 ÷ 10 × 15 ÷ 14 ≈ 11 weighted calls per spot (ADR 0003).
 */
export function planAheadQuery(spots: Spot[], s: ScoringSettings = DEFAULT_SCORING): EnsembleQuery {
  return {
    locations: spots.map((s) => ({ id: s.id, lat: s.lat, lon: s.lon, elevationM: s.topElevationM })),
    variables: ['precipitation', 'temperature_2m'],
    model: 'ecmwf_ifs025',
    forecastDays: s.planAhead.days,
  };
}

/** A range's likeliest snowy two days: the chance of the bar or more at its spot, and the runs' likely range. */
export interface SnowWindow {
  range: string;
  spotId: string;
  /** Local dates, YYYY-MM-DD. */
  from: string;
  until: string;
  /** 0–100: the share of runs with `planAhead.minCm48h` or more over the two days. */
  chancePct: number;
  /** The middle 80% of runs' totals, cm: 10th and 90th percentile. */
  lo: number;
  hi: number;
  runs: number;
}

/** What a run carries (#144): the windows and when the ensemble was read, ISO UTC. */
export interface PlanAhead {
  at: string;
  windows: SnowWindow[];
}

/**
 * Each run's new snow per local date, cm. A date counts only when it runs from local 00:00 to 23:00 and
 * every run has every one of its hours, so the 23- and 25-hour days when the clocks change count too.
 * Snow below `split.snowBelowC`, as in our split (`withOurSplit`).
 */
export function snowByRunAndDay(e: EnsembleSeries, s: ScoringSettings = DEFAULT_SCORING): Record<string, number[]> {
  const precip = e.members.precipitation ?? [];
  const temp = e.members.temperature_2m ?? [];
  const runs = Math.min(precip.length, temp.length);
  const byDate: Record<string, { hours: number[]; first: number; last: number; complete: boolean }> = {};
  e.times.forEach((t, i) => {
    const { date, hour } = localTime(t, s.daytime.timeZone);
    const day = (byDate[date] ??= { hours: [], first: hour, last: hour, complete: true });
    day.hours.push(i);
    day.last = hour;
    for (let r = 0; r < runs; r++) if (typeof precip[r]![i] !== 'number' || typeof temp[r]![i] !== 'number') day.complete = false;
  });
  const out: Record<string, number[]> = {};
  for (const [date, day] of Object.entries(byDate)) {
    if (!day.complete || day.first !== 0 || day.last !== 23 || runs === 0) continue;
    out[date] = Array.from({ length: runs }, (_, r) =>
      day.hours.reduce((cm, i) => {
        const t = temp[r]![i]!;
        return t < s.split.snowBelowC ? cm + (precip[r]![i]! * 100) / freshDensity(t) : cm;
      }, 0),
    );
  }
  return out;
}

/** The local date after `date` (YYYY-MM-DD). */
const dayAfter = (date: string) => new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

const percentile = (sorted: number[], q: number) => sorted[Math.round(q * (sorted.length - 1))]!;
const round = (cm: number) => Math.round(cm);

/**
 * The spot's likeliest two days in a row from `fromDate` on: the highest chance, then the higher median.
 * Only days next to each other on the calendar: a day left out for missing data never joins its neighbours.
 */
function likeliest(range: string, spotId: string, byDate: Record<string, number[]>, fromDate: string, s: ScoringSettings): SnowWindow | null {
  const dates = Object.keys(byDate).filter((d) => d >= fromDate).sort();
  let best: { w: SnowWindow; median: number } | null = null;
  for (let i = 0; i + 1 < dates.length; i++) {
    if (dates[i + 1] !== dayAfter(dates[i]!)) continue;
    const [a, b] = [byDate[dates[i]!]!, byDate[dates[i + 1]!]!];
    const totals = a.map((cm, r) => cm + b[r]!).sort((x, y) => x - y);
    const chancePct = Math.round((100 * totals.filter((cm) => cm >= s.planAhead.minCm48h).length) / totals.length);
    const median = percentile(totals, 0.5);
    const w: SnowWindow = { range, spotId, from: dates[i]!, until: dates[i + 1]!, chancePct, lo: round(percentile(totals, 0.1)), hi: round(percentile(totals, 0.9)), runs: totals.length };
    if (!best || chancePct > best.w.chancePct || (chancePct === best.w.chancePct && median > best.median)) best = { w, median };
  }
  return best?.w ?? null;
}

/**
 * Per range, its likeliest snowy two days from day `planAhead.fromDay` on (today is day 1), shown from
 * `planAhead.minChancePct`; the likeliest first. Days 1–3 are the daily forecast's (#97).
 */
export function snowWindows(ensembles: EnsembleSeries[], rangeOf: Record<string, string>, now: number, s: ScoringSettings = DEFAULT_SCORING): SnowWindow[] {
  const today = localDate(now, s.daytime.timeZone);
  const fromDate = new Date(Date.parse(`${today}T12:00:00Z`) + (s.planAhead.fromDay - 1) * 86_400_000).toISOString().slice(0, 10);
  const byRange = new Map<string, SnowWindow>();
  for (const e of ensembles) {
    const range = rangeOf[e.id];
    const w = range ? likeliest(range, e.id, snowByRunAndDay(e, s), fromDate, s) : null;
    if (!range || !w) continue;
    const held = byRange.get(range);
    if (!held || w.chancePct > held.chancePct || (w.chancePct === held.chancePct && w.hi > held.hi)) byRange.set(range, w);
  }
  return [...byRange.values()].filter((w) => w.chancePct >= s.planAhead.minChancePct).sort((a, b) => b.chancePct - a.chancePct || b.hi - a.hi);
}
