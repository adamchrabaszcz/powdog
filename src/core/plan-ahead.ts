// Plan ahead (#6, #142): snow chances 4–15 days out from the ECMWF ensemble's 51 runs, per range. Plain
// TypeScript, no I/O. Each run's snow is ours: precipitation is snow at or below `split.snowBelowC` at
// the summit, in cm by our new-snow density, as the snowpack does. Counting runs gives the chance.

import { dayAfter, dayLabel, daysLabel, fitTitle, localDate } from './labels.ts';
import type { EnsembleQuery, EnsembleSeries } from './open-meteo.ts';
import { localTime } from './scoring/day.ts';
import { DEFAULT_SCORING, type ScoringSettings } from './scoring/settings.ts';
import { snowCm } from './snow-cm.ts';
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

/** One spot's day from the ensemble (#178): the likely cm, the snowier runs' cm, the chance of a real day's snow. */
export interface DaySnow {
  /** The runs' median, cm. */
  cm: number;
  /** The 90th percentile: what the snowier runs bring, cm. */
  hi: number;
  /** 0–100: the share of runs with `planAhead.dayMinCm` or more that day. */
  chancePct: number;
}

/** spot id → local date → that day's snow, from day `planAhead.fromDay` on. */
export type PlanAheadDays = Record<string, Record<string, DaySnow>>;

/** spot id → local date → each run's cm that day, rounded (#196): the same spots and days as `PlanAheadDays`. */
export type PlanAheadRuns = Record<string, Record<string, number[]>>;

/**
 * What a run carries (#144): the windows and when the ensemble was read, ISO UTC; per day too (#178), and
 * each run's cm per day (#196), so a storm's low and high can be summed over its days. Both optional: runs
 * before them have none.
 */
export interface PlanAhead {
  at: string;
  windows: SnowWindow[];
  days?: PlanAheadDays;
  runs?: PlanAheadRuns;
}

/**
 * One ensemble hour's new snow, cm: our split (snow below `split.snowBelowC`, none above, #142), then the one
 * conversion (`snowCm`, #193). Plan ahead's runs and the short-range runs (#102) both count with it.
 * The ensemble now and then reports a little below 0 mm: that counts as none (#210).
 */
export const ensembleSnowCm = (precipMm: number, tempC: number, s: ScoringSettings = DEFAULT_SCORING) =>
  tempC < s.split.snowBelowC ? snowCm(Math.max(0, precipMm), tempC) : 0;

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
        return cm + ensembleSnowCm(precip[r]![i]!, temp[r]![i]!, s);
      }, 0),
    );
  }
  return out;
}

/** The `q` quantile (0–1) of sorted values, the nearest one: plan ahead's and the storms' (#196) low, likely and high. */
export const percentile = (sorted: number[], q: number) => sorted[Math.round(q * (sorted.length - 1))]!;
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

/** The first date plan ahead looks at: day `planAhead.fromDay` from `now` (today is day 1). */
const firstDate = (now: number, s: ScoringSettings) =>
  new Date(Date.parse(`${localDate(now, s.daytime.timeZone)}T12:00:00Z`) + (s.planAhead.fromDay - 1) * 86_400_000).toISOString().slice(0, 10);

/**
 * Every spot's snow per day from day `planAhead.fromDay` on (#178), for the phone page's strip: the runs'
 * median and 90th percentile, rounded, and the chance of `planAhead.dayMinCm` or more. A day the
 * ensemble doesn't fully cover is left out, as in `snowByRunAndDay`.
 */
export function snowDays(ensembles: EnsembleSeries[], now: number, s: ScoringSettings = DEFAULT_SCORING): PlanAheadDays {
  const from = firstDate(now, s);
  const out: PlanAheadDays = {};
  for (const e of ensembles) {
    for (const [date, runs] of Object.entries(snowByRunAndDay(e, s))) {
      if (date < from || runs.length === 0) continue;
      const sorted = [...runs].sort((a, b) => a - b);
      (out[e.id] ??= {})[date] = {
        cm: round(percentile(sorted, 0.5)),
        hi: round(percentile(sorted, 0.9)),
        chancePct: Math.round((100 * runs.filter((cm) => cm >= s.planAhead.dayMinCm).length) / runs.length),
      };
    }
  }
  return out;
}

/**
 * Every spot's runs per day (#196), the same days as `snowDays`: each run's cm, rounded, so a storm over
 * several days can be summed run by run (its low, likely and high, its chance) when it's served.
 */
export function snowRuns(ensembles: EnsembleSeries[], now: number, s: ScoringSettings = DEFAULT_SCORING): PlanAheadRuns {
  const from = firstDate(now, s);
  const out: PlanAheadRuns = {};
  for (const e of ensembles) {
    for (const [date, runs] of Object.entries(snowByRunAndDay(e, s))) {
      if (date < from || runs.length === 0) continue;
      (out[e.id] ??= {})[date] = runs.map(round);
    }
  }
  return out;
}

/**
 * Per range, its likeliest snowy two days from day `planAhead.fromDay` on (today is day 1), shown from
 * `planAhead.minChancePct`; the likeliest first. Days 1–3 are the daily forecast's (#97).
 */
export function snowWindows(ensembles: EnsembleSeries[], rangeOf: Record<string, string>, now: number, s: ScoringSettings = DEFAULT_SCORING): SnowWindow[] {
  const fromDate = firstDate(now, s);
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

/** What was told per range (#146): the window's last day, its chance, and whether the "very likely" one went out. */
export interface SentWindow {
  until: string;
  chancePct: number;
  again: boolean;
}

export interface PlanAheadAlert {
  range: string;
  sent: SentWindow;
  /** Under 40 characters (ADR 0007). */
  title: string;
  message: string;
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
const weekday = (date: string) => dayLabel(date).slice(0, 3);

/**
 * The plan-ahead heads-ups from one run (#146), per range: a window at `planAhead.alert.fromPct` or more,
 * only from the run that read the ensemble (never from one carried to a later run). Once per snowfall, as
 * the snowfall heads-up (#84): a window that starts by the day after the one told is the same, and its end
 * moves on with it. One more message only when its chance rises from below `againFromPct` to it. At most
 * `maxPerRun`, the likeliest first. `remember` is what to keep before any goes out: windows not over yet.
 */
export function planAheadAlerts(
  p: PlanAhead | undefined,
  runAt: string,
  names: Record<string, string>,
  sent: Readonly<Record<string, SentWindow>>,
  now: number,
  s: ScoringSettings = DEFAULT_SCORING,
): { alerts: PlanAheadAlert[]; remember: Record<string, SentWindow> } {
  const today = localDate(now, s.daytime.timeZone);
  const remember = Object.fromEntries(Object.entries(sent).filter(([, t]) => t.until >= today));
  if (!p || p.at !== runAt) return { alerts: [], remember };
  const a = s.planAhead.alert;
  const bar = s.planAhead.minCm48h;
  const out: PlanAheadAlert[] = [];
  for (const w of p.windows.filter((x) => x.chancePct >= a.fromPct)) {
    const before = remember[w.range];
    const same = before !== undefined && w.from <= dayAfter(before.until);
    const until = same && before.until > w.until ? before.until : w.until;
    const rose = same && !before.again && before.chancePct < a.againFromPct && w.chancePct >= a.againFromPct;
    if (same && !rose) {
      remember[w.range] = { ...before, until };
      continue;
    }
    const spot = names[w.spotId] ?? w.spotId;
    const [inFrom, inUntil] = [daysBetween(today, w.from), daysBetween(today, w.until)];
    out.push({
      range: w.range,
      sent: { until, chancePct: w.chancePct, again: rose },
      // "now" for the rise: a longer prefix would cut the range's name to a letter in 40 characters.
      title: fitTitle('📅 ', w.range, `: ${rose ? 'now ' : ''}${w.chancePct}% of ${bar}+ cm ${weekday(w.from)}–${weekday(w.until)}`),
      message: [
        `${rose ? 'Now very likely' : 'Likely snow'} in ${inFrom}–${inUntil} days: ${w.chancePct}% of ECMWF's ${w.runs} runs bring ${bar}+ cm at ${spot}, ` +
          `${daysLabel(w.from, w.until)} (most runs ${w.lo}–${w.hi} cm).`,
        `A coarse outlook: chances and timing. The ❄ heads-up follows when it's ${s.planAhead.fromDay - 1} days out.`,
      ].join('\n'),
    });
  }
  return { alerts: out.slice(0, a.maxPerRun), remember };
}
