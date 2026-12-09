// Storms (#196): a whole snowfall, days in a row, rather than its snowiest 48 h. A Snow card's opened
// groups and its strip's lines show each storm on the range's strip; the snowfall heads-up and the menu bar
// word the forecast's storm. Plain TypeScript, no I/O: built when a view is served, never stored, as plan
// ahead is read once a day and its first days become the forecast's the next day.

import { dayLabel, daysLabel } from './labels.ts';
import type { Model } from './open-meteo.ts';
import { type DaySnow as PlanDay, type SnowWindow, percentile } from './plan-ahead.ts';
import { DEFAULT_SCORING, type ScoringSettings } from './scoring/index.ts';
import type { Snowfall } from './snow-alerts.ts';
import type { DaySnow } from './snowfall.ts';

/** One range on the Snow screen: its snowfall in the forecast, its likeliest plan-ahead window, or both. */
export interface RangeSnow {
  range: string;
  fall?: Snowfall;
  window?: SnowWindow;
}

/** The ranges with snow coming, one each: a range's snowfall and its window together; the snowfalls' order, then the windows'. */
export function snowRanges(snow: Snowfall[] = [], windows: SnowWindow[] = []): RangeSnow[] {
  const out = new Map<string, RangeSnow>();
  for (const fall of snow) out.set(fall.range, { range: fall.range, fall });
  for (const window of windows) out.set(window.range, { ...(out.get(window.range) ?? { range: window.range }), window });
  return [...out.values()];
}

/**
 * The spots a range's days come from: the forecast's snowfall spot, plan ahead's window spot, each standing
 * in for the other. One place, so the strip and its storms never read different spots.
 */
export const daySpots = (r: RangeSnow) => ({ forecast: r.fall?.spotId ?? r.window?.spotId, plan: r.window?.spotId ?? r.fall?.spotId });

/** Plan ahead's part of a storm: the runs' low (10th), likely (median) and high (90th) over its days, and the chance of `planAhead.minCm48h`. */
export interface StormPlan {
  from: string;
  until: string;
  /** cm. Without the runs (plan ahead carried from before #196): the days' medians added up, and nothing else. */
  likely: number;
  lo?: number;
  hi?: number;
  /** 0–100: the share of runs with `planAhead.minCm48h` or more over its days. */
  chancePct?: number;
  runs?: number;
}

export interface Storm {
  /** Local dates, YYYY-MM-DD. */
  from: string;
  until: string;
  /** The forecast's last day in it; absent for a storm only in plan ahead. */
  forecastUntil?: string;
  /** Each model's total over the storm's forecast days, cm, rounded: only the models with every one of those days. */
  models: Partial<Record<Model, number>>;
  /** The forecast's days, the models blended, cm, rounded; 0 without forecast days. */
  forecastCm: number;
  plan?: StormPlan;
  /** The forecast's cm and plan ahead's likely cm. */
  totalCm: number;
  /** It reaches the forecast's last day and nothing was read after it (plan ahead missing or too old). */
  stillSnowing: boolean;
  /** The spot of its forecast days and of its plan-ahead days. */
  spots: { forecast?: string; plan?: string };
}

/** What a range's storms are read from: its forecast spot's days and its plan spot's days and runs, over the strip's dates. */
export interface StormInput {
  forecast?: Record<string, DaySnow> | undefined;
  plan?: { days?: Record<string, PlanDay> | undefined; runs?: Record<string, number[]> | undefined } | undefined;
  spots: { forecast?: string | undefined; plan?: string | undefined };
  /** The strip's first and last day. */
  from: string;
  until: string;
}

type Day = { date: string; kind: 'forecast'; snow: DaySnow } | { date: string; kind: 'plan'; snow: PlanDay } | { date: string; kind: 'none' };

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The strip's days in order, as `stripDays` draws them: the forecast's where it has the day, else plan ahead's. */
function dayRow(input: StormInput): Day[] {
  const out: Day[] = [];
  for (let date = input.from; date <= input.until; date = addDays(date, 1)) {
    const f = input.forecast?.[date];
    const p = input.plan?.days?.[date];
    out.push(f ? { date, kind: 'forecast', snow: f } : p ? { date, kind: 'plan', snow: p } : { date, kind: 'none' });
  }
  return out;
}

/** A storm's day: the forecast's rounded as the strip writes it, at `forecastDayMinCm`; plan ahead's median at `planDayMinCm`. */
const stormy = (d: Day, s: ScoringSettings) =>
  d.kind === 'forecast' ? Math.round(d.snow.cm) >= s.snowStorm.forecastDayMinCm : d.kind === 'plan' && d.snow.cm >= s.snowStorm.planDayMinCm;

/** The stormy days' runs: each a list of days in a row; a day below its bar or without figures ends one. */
function spans<T>(days: T[], keep: (d: T) => boolean): T[][] {
  const out: T[][] = [];
  let open: T[] | null = null;
  for (const d of days) {
    if (!keep(d)) open = null;
    else if (open) open.push(d);
    else out.push((open = [d]));
  }
  return out;
}

/** Each model's total over the days, cm: a model counts when it covers every one of them, as the heads-up's 48 h. */
export function modelTotals(days: DaySnow[]): Partial<Record<Model, number>> {
  const models = (Object.keys(days[0]?.byModel ?? {}) as Model[]).filter((m) => days.every((d) => typeof d.byModel[m] === 'number'));
  return Object.fromEntries(models.map((m) => [m, days.reduce((n, d) => n + d.byModel[m]!, 0)]));
}

/** Plan ahead's part over its days: run by run when every day has its runs, else the medians added up. */
function planPart(days: { date: string; snow: PlanDay }[], runs: Record<string, number[]> | undefined, s: ScoringSettings): StormPlan {
  const [from, until] = [days[0]!.date, days.at(-1)!.date];
  const byDay = days.map((d) => runs?.[d.date]);
  const n = byDay[0]?.length ?? 0;
  if (n === 0 || !byDay.every((r) => r?.length === n)) return { from, until, likely: days.reduce((cm, d) => cm + d.snow.cm, 0) };
  const totals = Array.from({ length: n }, (_, r) => byDay.reduce((cm, day) => cm + day![r]!, 0)).sort((a, b) => a - b);
  return {
    from,
    until,
    lo: Math.round(percentile(totals, 0.1)),
    likely: Math.round(percentile(totals, 0.5)),
    hi: Math.round(percentile(totals, 0.9)),
    chancePct: Math.round((100 * totals.filter((cm) => cm >= s.planAhead.minCm48h).length) / n),
    runs: n,
  };
}

/**
 * A range's storms over its strip, in order (#196): days in a row at the bar, the forecast's (`forecastDayMinCm`)
 * or plan ahead's (`planDayMinCm`); one that runs from the forecast into plan ahead is one storm.
 */
export function storms(input: StormInput, s: ScoringSettings = DEFAULT_SCORING): Storm[] {
  const row = dayRow(input);
  return spans(row, (d) => stormy(d, s)).map((span): Storm => {
    const forecast = span.flatMap((d) => (d.kind === 'forecast' ? [d] : []));
    const plan = span.flatMap((d) => (d.kind === 'plan' ? [d] : []));
    const until = span.at(-1)!;
    const next = row.find((d) => d.date > until.date);
    const models = Object.fromEntries(Object.entries(modelTotals(forecast.map((d) => d.snow))).map(([m, cm]) => [m, Math.round(cm)]));
    const forecastCm = Math.round(forecast.reduce((cm, d) => cm + d.snow.cm, 0));
    const planned = plan.length ? planPart(plan, input.plan?.runs, s) : undefined;
    return {
      from: span[0]!.date,
      until: until.date,
      ...(forecast.length > 0 && { forecastUntil: forecast.at(-1)!.date }),
      models,
      forecastCm,
      ...(planned && { plan: planned }),
      totalCm: forecastCm + (planned?.likely ?? 0),
      stillSnowing: until.kind === 'forecast' && (!next || next.kind === 'none'),
      spots: {
        ...(forecast.length > 0 && input.spots.forecast !== undefined && { forecast: input.spots.forecast }),
        ...(plan.length > 0 && input.spots.plan !== undefined && { plan: input.spots.plan }),
      },
    };
  });
}

/** The forecast's storm around a snowfall (#196), for the heads-up and the menu bar: forecast days only. */
export interface ForecastStorm {
  from: string;
  until: string;
  /** The models blended, cm. */
  cm: number;
  /** The models' lowest and highest total; null when fewer than two cover every day. */
  lo: number | null;
  hi: number | null;
  byModel: Partial<Record<Model, number>>;
  /** It reaches the forecast's last day: more may come after. */
  stillSnowing: boolean;
}

/**
 * The forecast's storm that holds the snowfall's snowiest day: that day's run of days at
 * `snowStorm.forecastDayMinCm`. Null when the spot has no such day there.
 */
export function forecastStorm(byDate: Record<string, DaySnow>, f: Pick<Snowfall, 'from' | 'until'>, s: ScoringSettings = DEFAULT_SCORING): ForecastStorm | null {
  const dates = Object.keys(byDate).sort();
  const peak = dates.filter((d) => d >= f.from && d <= f.until).sort((a, b) => byDate[b]!.cm - byDate[a]!.cm)[0];
  const days = dates.map((date, i) => ({ date, gap: i > 0 && addDays(dates[i - 1]!, 1) !== date, snow: byDate[date]! }));
  // A missing date ends a storm as a day below the bar does.
  const span = spans(
    days.flatMap((d) => (d.gap ? [null, d] : [d])),
    (d) => d !== null && Math.round(d.snow.cm) >= s.snowStorm.forecastDayMinCm,
  ).find((x) => x.some((d) => d!.date === peak));
  if (!span) return null;
  const snow = span.map((d) => d!.snow);
  const byModel = modelTotals(snow);
  const totals = Object.values(byModel) as number[];
  return {
    from: span[0]!.date,
    until: span.at(-1)!.date,
    cm: snow.reduce((n, d) => n + d.cm, 0),
    lo: totals.length > 1 ? Math.min(...totals) : null,
    hi: totals.length > 1 ? Math.max(...totals) : null,
    byModel,
    stillSnowing: span.at(-1)!.date === dates.at(-1),
  };
}

/** A storm's days as the cards and the heads-up name them: "Wed 9–Tue 15", one day "Wed 9". */
export const stormDays = (x: { from: string; until: string }) =>
  x.from === x.until ? dayLabel(x.from).replace(/ \w+$/, '') : daysLabel(x.from, x.until).replace(/ \w+$/, '');
