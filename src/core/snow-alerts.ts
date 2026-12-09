// The snowfall heads-up (#84): when a big snowfall is coming to a range, tell the user once, with when,
// how much, how sure, and where to go after it. Plain TypeScript, no I/O: the Worker remembers what was
// sent and sends the messages.

import { MODE_ICON, dayAfter, dayLabel, fitTitle, localDate } from './labels.ts';
import type { Model } from './open-meteo.ts';
import { bestOf, leadingModes, wouldAlert } from './precedence.ts';
import { DEFAULT_SCORING, POWDER_MODES, type ScoringSettings } from './scoring/index.ts';
import type { LatestView } from './serve.ts';
import type { SnowSummary } from './snowfall.ts';
import { type ForecastStorm, forecastStorm, stormDays } from './storms.ts';

/** What was announced per range: the amount, the snowfall's last day, and whether an update went out. */
export interface SentSnow {
  cm: number;
  until: string;
  updated: boolean;
}

export interface SnowAlert {
  range: string;
  sent: SentSnow;
  /** Under 40 characters (ADR 0007). */
  title: string;
  message: string;
}

const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const weekday = (date: string) => WEEKDAY.format(new Date(`${date}T12:00:00Z`));
const round = (cm: number) => Math.round(cm);

/**
 * A range's coming snowfall: its snowiest spot's snowiest two days in a row (or the last day alone), the
 * models blended, their range, and each model's own total (a model counts when it covers every day).
 */
export interface Snowfall {
  range: string;
  spotId: string;
  from: string;
  until: string;
  cm: number;
  lo: number | null;
  hi: number | null;
  byModel: Partial<Record<Model, number>>;
  /**
   * The forecast's whole storm around these two days (#196), which the heads-up and the menu bar word;
   * absent from a Worker before it, which words the two days.
   */
  storm?: ForecastStorm;
}

function snowiest(range: string, spotId: string, byDate: SnowSummary[string], from: string): Snowfall | null {
  const dates = Object.keys(byDate).filter((d) => d >= from).sort();
  let best: Snowfall | null = null;
  for (let i = 0; i < dates.length; i++) {
    const window = dates.slice(i, i + 2);
    const days = window.map((d) => byDate[d]!);
    const cm = days.reduce((n, d) => n + d.cm, 0);
    // A model counts when it covers every day of the window.
    const models = (Object.keys(days[0]!.byModel) as Model[]).filter((m) => days.every((d) => typeof d.byModel[m] === 'number'));
    const byModel = Object.fromEntries(models.map((m) => [m, days.reduce((n, d) => n + d.byModel[m]!, 0)])) as Partial<Record<Model, number>>;
    const totals = Object.values(byModel);
    const candidate: Snowfall = {
      range,
      spotId,
      from: window[0]!,
      until: window[window.length - 1]!,
      cm,
      lo: totals.length > 1 ? Math.min(...totals) : null,
      hi: totals.length > 1 ? Math.max(...totals) : null,
      byModel,
    };
    if (!best || cm > best.cm) best = candidate;
  }
  return best;
}

/**
 * The big snowfalls coming, one per range at most, the snowiest first (#97): per range its snowiest
 * spot's snowiest two days from today on, at `snowAlerts.minCm48h` or more, with the forecast's whole
 * storm around them at that spot (#196). The heads-up (#84) and the menu bar both use this, so they
 * always agree on what's coming.
 */
export function upcomingSnowfalls(snow: SnowSummary, rangeOf: Record<string, string>, now: number, s: ScoringSettings = DEFAULT_SCORING): Snowfall[] {
  const from = localDate(now, s.daytime.timeZone);
  const byRange = new Map<string, Snowfall>();
  for (const [spotId, byDate] of Object.entries(snow)) {
    const range = rangeOf[spotId];
    const f = range ? snowiest(range, spotId, byDate, from) : null;
    if (range && f && (!byRange.has(range) || f.cm > byRange.get(range)!.cm)) byRange.set(range, f);
  }
  return [...byRange.values()]
    .filter((f) => f.cm >= s.snowAlerts.minCm48h)
    .sort((a, b) => b.cm - a.cm)
    .map((f) => {
      // From today on, as the snowfall: a day that has passed is never part of what's coming.
      const storm = forecastStorm(Object.fromEntries(Object.entries(snow[f.spotId]!).filter(([d]) => d >= from)), f, s);
      return storm ? { ...f, storm } : f;
    });
}

/** "Thu–Fri", or "Thu" for one day. */
export const snowfallDays = (f: Pick<Snowfall, 'from' | 'until'>) => (f.from === f.until ? weekday(f.from) : `${weekday(f.from)}–${weekday(f.until)}`);
/** "20–30 cm" from the models, or "about 24 cm" when fewer than two models cover it. */
export const snowfallAmount = (f: Pick<Snowfall, 'lo' | 'hi' | 'cm'>) =>
  f.lo !== null && f.hi !== null && round(f.lo) !== round(f.hi) ? `${round(f.lo)}–${round(f.hi)} cm` : `about ${round(f.cm)} cm`;

/** The storm a snowfall's words cover (#196): the forecast's whole storm, or its two days from a Worker before it. */
export const snowfallStorm = (f: Snowfall): ForecastStorm =>
  f.storm ?? { from: f.from, until: f.until, cm: f.cm, lo: f.lo, hi: f.hi, byModel: f.byModel, stillSnowing: false };

/** A storm's days, short: "Wed–Fri", with "+" when it reaches the forecast's last day (#196). */
export const stormWhen = (st: ForecastStorm) => `${snowfallDays(st)}${st.stillSnowing ? '+' : ''}`;

/**
 * The storm's first line (#196), shared by the heads-up and the menu bar: "Heaviest at Szrenica: about 48 cm
 * over Wed 9–Fri 11, still snowing on Fri (models 47–57 cm)."
 */
export function snowfallHeaviest(f: Snowfall, spot: string): string {
  const st = snowfallStorm(f);
  const still = st.stillSnowing ? `, still snowing on ${weekday(st.until)}` : '';
  const models = st.lo !== null && st.hi !== null ? ` (models ${round(st.lo)}–${round(st.hi)} cm)` : '';
  return `Heaviest at ${spot}: about ${round(st.cm)} cm over ${stormDays(st)}${still}${models}.`;
}

/**
 * The short-range runs on a snowfall (#102): "34 of 60 runs bring 15+ cm (57%)", over the two days from its
 * first; null without them (a run before #102, a failed read, too few runs). Shared by the heads-up and the
 * menu bar, so both say the same.
 */
export function snowfallRuns(view: Pick<LatestView, 'shortRange'>, f: Pick<Snowfall, 'spotId' | 'from'>, s: ScoringSettings = DEFAULT_SCORING): string | null {
  const two = view.shortRange?.twoDays[f.spotId]?.[f.from];
  if (!two) return null;
  return `${Math.round((two.chancePct * two.runs) / 100)} of ${two.runs} runs bring ${s.snowAlerts.minCm48h}+ cm (${two.chancePct}%)`;
}

/** "❄️ Karkonosze: 47–57 cm Wed–Fri+": the whole storm (#196). */
const title = (prefix: string, range: string, f: Snowfall) => {
  const st = snowfallStorm(f);
  return fitTitle(`${prefix} `, range, `: ${snowfallAmount(st)} ${stormWhen(st)}`);
};
/**
 * The best pick per day from the snowfall's last day on, avalanche note first. Shared by the heads-up and
 * the menu bar's snowfall line (#97), so both say the same. Piste only on a day without a powder pick
 * that would alert, as for pick alerts (#106); a Worker from before Piste serves the powder modes only.
 */
export function snowfallAfter(view: LatestView, f: Pick<Snowfall, 'until'>, s: ScoringSettings = DEFAULT_SCORING): string[] {
  const lines: string[] = [];
  const dates = [...new Set(POWDER_MODES.flatMap((m) => view.modes[m].map((d) => d.date)))].filter((d) => d >= f.until).sort();
  for (const date of dates) {
    let best: { icon: string; name: string; score: number; confidence: string; note: string } | null = null;
    for (const mode of leadingModes(view, [date], (p) => wouldAlert(p, s))) {
      const pick = bestOf(view.modes[mode].find((d) => d.date === date));
      if (pick && (!best || pick.score > best.score)) {
        best = { icon: MODE_ICON[mode], name: view.spotNames[pick.spotId] ?? pick.spotId, score: pick.score, confidence: pick.confidence, note: pick.reasons[0] ?? '' };
      }
    }
    if (best) lines.push(`${dayLabel(date)}: ${best.icon} ${best.name} ${best.score} · ${best.confidence} (${best.note})`);
  }
  return lines.length ? ['After it:', ...lines] : ['Too early to name spots after it: powdog alerts when a top pick appears.'];
}

export interface SnowNews {
  /** To send, the snowiest first, at most `snowAlerts.maxPerRun`. */
  alerts: SnowAlert[];
  /** What to remember before any of `alerts` goes out: snowfalls not over yet, their end moved on while it keeps snowing. */
  remember: Record<string, SentSnow>;
}

/**
 * New heads-ups from one run, per range: its snowiest spot's snowiest two days at the bar. Once per
 * snowfall: one that starts by the day after the end already told is the same snowfall, and that end
 * moves on with it, so a long storm stays one heads-up. It gets one update when the forecast grows to
 * `updateFactor` times the amount told, then nothing more. Nothing from an out-of-date run.
 */
export function snowAlerts(
  snow: SnowSummary,
  rangeOf: Record<string, string>,
  view: LatestView,
  sent: Readonly<Record<string, SentSnow>>,
  now: number,
  s: ScoringSettings = DEFAULT_SCORING,
): SnowNews {
  const from = localDate(now, s.daytime.timeZone);
  // Snowfalls that are over are forgotten.
  const remember = Object.fromEntries(Object.entries(sent).filter(([, t]) => t.until >= from));
  if (view.outOfDate) return { alerts: [], remember };

  const out: SnowAlert[] = [];
  for (const f of upcomingSnowfalls(snow, rangeOf, now, s)) {
    const range = f.range;
    const before = remember[range];
    // The same snowfall as one already told about: it starts by the day after the end told.
    const same = before && f.from <= dayAfter(before.until);
    const until = same && before.until > f.until ? before.until : f.until;
    if (same && (before.updated || f.cm < before.cm * s.snowAlerts.updateFactor)) {
      remember[range] = { ...before, until };
      continue;
    }
    const spot = view.spotNames[f.spotId] ?? f.spotId;
    // The words cover the whole storm (#196); the runs' line stays on the 48 h, "After it" from the storm's end.
    const message = [
      `${same ? 'More snow than first forecast. ' : ''}${snowfallHeaviest(f, spot)}`,
      ...[snowfallRuns(view, f, s)].flatMap((runs) => (runs ? [`${runs}.`] : [])),
      ...snowfallAfter(view, snowfallStorm(f), s),
    ].join('\n');
    out.push({
      range,
      sent: { cm: f.cm, until, updated: !!same },
      title: title(same ? '❄️ More:' : '❄️', range, f),
      message,
    });
  }
  // One storm can cover many ranges: the snowiest few, so the phone doesn't buzz a dozen times.
  out.sort((a, b) => b.sent.cm - a.sent.cm);
  return { alerts: out.slice(0, s.snowAlerts.maxPerRun), remember };
}
