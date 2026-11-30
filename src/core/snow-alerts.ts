// The snowfall heads-up (#84): when a big snowfall is coming to a range, tell the user once, with when,
// how much, how sure, and where to go after it. Plain TypeScript, no I/O: the Worker remembers what was
// sent and sends the messages.

import { MODE_ICON, dayLabel, localDate } from './labels.ts';
import { DEFAULT_SCORING, MODES, type ScoringSettings } from './scoring/index.ts';
import type { LatestView } from './serve.ts';
import type { SnowSummary } from './snowfall.ts';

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

const TITLE_MAX = 40;
const WEEKDAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const weekday = (date: string) => WEEKDAY.format(new Date(`${date}T12:00:00Z`));
const round = (cm: number) => Math.round(cm);

/** The snowiest two days in a row (or the last day alone) at one spot: blended cm and the models' range. */
interface Snowfall {
  spotId: string;
  from: string;
  until: string;
  cm: number;
  lo: number | null;
  hi: number | null;
}

function snowiest(spotId: string, byDate: SnowSummary[string], from: string): Snowfall | null {
  const dates = Object.keys(byDate).filter((d) => d >= from).sort();
  let best: Snowfall | null = null;
  for (let i = 0; i < dates.length; i++) {
    const window = dates.slice(i, i + 2);
    const days = window.map((d) => byDate[d]!);
    const cm = days.reduce((n, d) => n + d.cm, 0);
    // A model counts when it covers every day of the window.
    const models = Object.keys(days[0]!.byModel).filter((m) => days.every((d) => typeof d.byModel[m as keyof typeof d.byModel] === 'number'));
    const totals = models.map((m) => days.reduce((n, d) => n + (d.byModel[m as keyof typeof d.byModel] as number), 0));
    const candidate: Snowfall = {
      spotId,
      from: window[0]!,
      until: window[window.length - 1]!,
      cm,
      lo: totals.length > 1 ? Math.min(...totals) : null,
      hi: totals.length > 1 ? Math.max(...totals) : null,
    };
    if (!best || cm > best.cm) best = candidate;
  }
  return best;
}

/** "Thu–Fri", or "Thu" for one day. */
const when = (f: Snowfall) => (f.from === f.until ? weekday(f.from) : `${weekday(f.from)}–${weekday(f.until)}`);
/** "20–30 cm" from the models, or "about 24 cm" when fewer than two models cover it. */
const amount = (f: Snowfall) => (f.lo !== null && f.hi !== null && round(f.lo) !== round(f.hi) ? `${round(f.lo)}–${round(f.hi)} cm` : `about ${round(f.cm)} cm`);

function title(prefix: string, range: string, f: Snowfall): string {
  const tail = `: ${amount(f)} ${when(f)}`;
  const room = TITLE_MAX - [...`${prefix} ${tail}`].length;
  const name = [...range].length > room ? `${[...range].slice(0, room - 1).join('')}…` : range;
  return `${prefix} ${name}${tail}`;
}

/** The best pick per day from the snowfall's last day on, across the modes, avalanche note first. */
function after(view: LatestView, f: Snowfall): string[] {
  const lines: string[] = [];
  const dates = [...new Set(MODES.flatMap((m) => view.modes[m].map((d) => d.date)))].filter((d) => d >= f.until).sort();
  for (const date of dates) {
    let best: { icon: string; name: string; score: number; confidence: string; note: string } | null = null;
    for (const mode of MODES) {
      const day = view.modes[mode].find((d) => d.date === date);
      const pick = day?.picks.find((p) => p.spotId === day.best);
      if (pick && (!best || pick.score > best.score)) {
        best = { icon: MODE_ICON[mode], name: view.spotNames[pick.spotId] ?? pick.spotId, score: pick.score, confidence: pick.confidence, note: pick.reasons[0] ?? '' };
      }
    }
    if (best) lines.push(`${dayLabel(date)}: ${best.icon} ${best.name} ${best.score} · ${best.confidence} (${best.note})`);
  }
  return lines.length ? ['After it:', ...lines] : ['Too early to name spots after it: powdog alerts when a top pick appears.'];
}

/**
 * New heads-ups from one run, per range: its snowiest spot's snowiest two days at the bar. Once per
 * snowfall: a range already told about a snowfall that isn't over gets one update when the forecast
 * grows to `updateFactor` times the amount told, then nothing more. Nothing from an out-of-date run.
 */
export function snowAlerts(
  snow: SnowSummary,
  rangeOf: Record<string, string>,
  view: LatestView,
  sent: Readonly<Record<string, SentSnow>>,
  now: number,
  s: ScoringSettings = DEFAULT_SCORING,
): SnowAlert[] {
  if (view.outOfDate) return [];
  const from = localDate(now, s.daytime.timeZone);
  const byRange = new Map<string, Snowfall>();
  for (const [spotId, byDate] of Object.entries(snow)) {
    const range = rangeOf[spotId];
    const f = range ? snowiest(spotId, byDate, from) : null;
    if (range && f && (!byRange.has(range) || f.cm > byRange.get(range)!.cm)) byRange.set(range, f);
  }

  const out: SnowAlert[] = [];
  for (const [range, f] of byRange) {
    if (f.cm < s.snowAlerts.minCm48h) continue;
    const before = sent[range];
    // The same snowfall as one already told about: it isn't over by the time this one starts.
    const same = before && before.until >= f.from;
    if (same && (before.updated || f.cm < before.cm * s.snowAlerts.updateFactor)) continue;
    const spot = view.spotNames[f.spotId] ?? f.spotId;
    const message = [
      `${same ? 'More snow than first forecast. ' : ''}Heaviest at ${spot}: about ${round(f.cm)} cm in ${f.from === f.until ? 'a day' : '48 h'}` +
        `${f.lo !== null && f.hi !== null ? ` (models ${round(f.lo)}–${round(f.hi)} cm)` : ''}, ${dayLabel(f.from)}${f.from === f.until ? '' : `–${dayLabel(f.until)}`}.`,
      ...after(view, f),
    ].join('\n');
    out.push({
      range,
      sent: { cm: f.cm, until: f.until, updated: !!same },
      title: title(same ? '❄️ More:' : '❄️', range, f),
      message,
    });
  }
  return out;
}
