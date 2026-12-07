// Days 1–3 from the short-range ensembles (#102, ADR 0003): ICON-D2-EPS where it covers a spot and
// ICON-EU-EPS everywhere, read at every run, their runs pooled per spot. They give chances, the snowier
// runs' cm and how many runs agree with the score's snow; never the amounts shown, which stay the
// deterministic models'. Agreement does compare the runs' cm with the models': if ICON-EU-EPS's ~13 km grid
// undercounts summit snow, runs fall outside the band more often and confidence drops too often. The band
// (50% or 5 cm) is wide for that reason, and #194 checks how often the runs lower confidence after a week;
// if they're biased, the forecast check (#101) corrects their amounts. Plain TypeScript, no I/O.

import { EXPECTED_GAPS } from './coverage.ts';
import { dayAfter, localDate } from './labels.ts';
import type { EnsembleQuery, EnsembleSeries } from './open-meteo.ts';
import { ensembleSnowCm } from './plan-ahead.ts';
import { localTime } from './scoring/day.ts';
import { DEFAULT_SCORING, type ScoringSettings } from './scoring/settings.ts';
import type { Confidence } from './scoring/types.ts';
import type { Spot } from './spots.ts';

const HOUR = 3_600_000;

/**
 * The two requests: ICON-D2-EPS only for the spots in its area (one spot outside makes Open-Meteo refuse
 * the whole request, measured 7 Dec), ICON-EU-EPS for every spot; precipitation and temperature only, our
 * split and density make the snow, as for plan ahead.
 */
export function shortRangeQueries(spots: Spot[], s: ScoringSettings = DEFAULT_SCORING): EnsembleQuery[] {
  const at = (x: Spot) => ({ id: x.id, lat: x.lat, lon: x.lon, elevationM: x.topElevationM });
  const outside = new Set(EXPECTED_GAPS.icon_d2_eps?.notAt ?? []);
  const inArea = spots.filter((x) => !outside.has(x.id));
  return [
    ...(inArea.length ? [{ locations: inArea.map(at), variables: ['precipitation', 'temperature_2m'], model: 'icon_d2_eps', forecastDays: s.shortRange.d2Days } as EnsembleQuery] : []),
    { locations: spots.map(at), variables: ['precipitation', 'temperature_2m'], model: 'icon_eu_eps', forecastDays: s.shortRange.euDays },
  ];
}

/** One run at one spot: its new snow per hour, cm, from its first hour on; null where it has no value. */
export interface Run {
  /** The first hour's start, ms since the epoch (UTC). */
  from: number;
  cm: (number | null)[];
}

/** spot id → every run of every short-range ensemble that has the spot, pooled. */
export type ShortRangeRuns = Record<string, Run[]>;

/** Every run of the ensembles per spot, the models' runs side by side (#102: pooled). */
export function pooledRuns(ensembles: EnsembleSeries[], s: ScoringSettings = DEFAULT_SCORING): ShortRangeRuns {
  const out: ShortRangeRuns = {};
  for (const e of ensembles) {
    const precip = e.members.precipitation ?? [];
    const temp = e.members.temperature_2m ?? [];
    const from = Date.parse(e.times[0] ?? '');
    if (Number.isNaN(from)) continue;
    for (let r = 0; r < Math.min(precip.length, temp.length); r++) {
      const cm = e.times.map((_, i) => {
        const [p, t] = [precip[r]![i], temp[r]![i]];
        return typeof p === 'number' && typeof t === 'number' ? ensembleSnowCm(p, t, s) : null;
      });
      (out[e.id] ??= []).push({ from, cm });
    }
  }
  return out;
}

/** Each run's snow over the hours from `from` to `to` (ms), for the runs that have every one of them. */
export function runTotals(runs: Run[], from: number, to: number): number[] {
  return runs.flatMap((r) => {
    const [a, b] = [(from - r.from) / HOUR, (to - r.from) / HOUR];
    if (a < 0 || b > r.cm.length || b <= a) return [];
    const hours = r.cm.slice(a, b);
    return hours.every((cm) => cm !== null) ? [(hours as number[]).reduce((x, y) => x + y, 0)] : [];
  });
}

/** How many runs agree with the snow the score counts, of how many had the hours (#102). */
export interface RunsAgreement {
  agree: number;
  runs: number;
}

/**
 * How many runs agree with the models on the snow still to fall in the score's window, from `from` to
 * `to`: within `agreeWithinPct` % of the models' `modelsCm`, or `agreeWithinCm`, whichever is wider. Null
 * when nothing is left to fall in the window or too few runs have its hours: no say.
 */
export function runsAgreement(runs: Run[], from: number, to: number, modelsCm: number, s: ScoringSettings = DEFAULT_SCORING): RunsAgreement | null {
  const c = s.shortRange;
  if (to <= from) return null;
  const totals = runTotals(runs, from, to);
  if (totals.length < c.minRuns) return null;
  const within = Math.max(c.agreeWithinCm, (modelsCm * c.agreeWithinPct) / 100);
  return { agree: totals.filter((cm) => Math.abs(cm - modelsCm) <= within).length, runs: totals.length };
}

/** Confidence from the runs' agreement, and why when it isn't high; no say keeps it high, the other checks decide. */
export function runsConfidence(a: RunsAgreement | null | undefined, s: ScoringSettings = DEFAULT_SCORING): { confidence: Confidence; reason: string | null } {
  if (!a) return { confidence: 'high', reason: null };
  const pct = (100 * a.agree) / a.runs;
  if (pct >= s.shortRange.highFromPct) return { confidence: 'high', reason: null };
  return { confidence: pct < s.shortRange.lowBelowPct ? 'low' : 'medium', reason: `${a.agree} of ${a.runs} runs agree on the snow still to come` };
}

/** Local midnight starting `date`, ms (UTC): searched hour by hour around UTC midnight, so any offset and clock change fits. */
function midnight(date: string, s: ScoringSettings): number {
  const utcMidnight = Date.parse(`${date}T00:00:00Z`);
  for (let h = -14; h <= 14; h++) {
    const at = utcMidnight + h * HOUR;
    const local = localTime(new Date(at).toISOString(), s.daytime.timeZone);
    if (local.date === date && local.hour === 0) return at;
  }
  return utcMidnight;
}

/** A day of the strip from the runs (#102): the snowier runs' cm (90th percentile) and the chance of `planAhead.dayMinCm` or more. */
export interface ShortRangeDay {
  hi: number;
  chancePct: number;
  runs: number;
}

/** Two days in a row from the runs, for the snowfall heads-up: the chance of `snowAlerts.minCm48h` or more. */
export interface ShortRangeTwoDays {
  chancePct: number;
  runs: number;
}

/** What the run carries from the short-range ensembles: per spot and local date, days 1–3 and the two-day windows starting on days 1 and 2. */
export interface ShortRange {
  days: Record<string, Record<string, ShortRangeDay>>;
  twoDays: Record<string, Record<string, ShortRangeTwoDays>>;
}

const p90 = (totals: number[]) => [...totals].sort((a, b) => a - b)[Math.round(0.9 * (totals.length - 1))]!;
const share = (totals: number[], bar: number) => Math.round((100 * totals.filter((cm) => cm >= bar).length) / totals.length);

/**
 * Days 1–3 per spot (#102), whole local days; and the two days from day 1 and from day 2. Today's runs only
 * start now, so the models' snow already fallen today (`fallenToday`, cm per spot, `snowSoFarTodayCm`) is
 * added to every run: no run can differ on it, and day 1 then covers the same hours as the forecast's bar
 * and the heads-up's amount it sits next to (#192 review). A day or window with fewer than
 * `shortRange.minRuns` runs covering it is left out.
 */
export function shortRangeSummary(runs: ShortRangeRuns, now: number, s: ScoringSettings = DEFAULT_SCORING, fallenToday: Record<string, number> = {}): ShortRange {
  const today = localDate(now, s.daytime.timeZone);
  const dates = [today, dayAfter(today), dayAfter(dayAfter(today))];
  const start = (date: string) => (date === today ? Math.floor(now / HOUR) * HOUR : midnight(date, s));
  const end = (date: string) => midnight(dayAfter(date), s);
  const out: ShortRange = { days: {}, twoDays: {} };
  for (const [spotId, spotRuns] of Object.entries(runs)) {
    // What has fallen today, the same in every run, for the windows that start today.
    const totalsFrom = (date: string, until: number) => {
      const fallen = date === today ? (fallenToday[spotId] ?? 0) : 0;
      return runTotals(spotRuns, start(date), until).map((cm) => cm + fallen);
    };
    for (const date of dates) {
      const totals = totalsFrom(date, end(date));
      if (totals.length >= s.shortRange.minRuns) {
        (out.days[spotId] ??= {})[date] = { hi: Math.round(p90(totals)), chancePct: share(totals, s.planAhead.dayMinCm), runs: totals.length };
      }
    }
    for (const date of dates.slice(0, 2)) {
      const totals = totalsFrom(date, end(dayAfter(date)));
      if (totals.length >= s.shortRange.minRuns) (out.twoDays[spotId] ??= {})[date] = { chancePct: share(totals, s.snowAlerts.minCm48h), runs: totals.length };
    }
  }
  return out;
}
