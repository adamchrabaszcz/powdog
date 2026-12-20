// The menu bar (#25, #94): one user's picks as SwiftBar text: a title line, then the menu. Plain TypeScript,
// no I/O; the script in menubar/ fetches, picks the icon and prints.
//
// The menu is short on purpose: per mode one line per day with that day's best pick; everything else
// (reasons, the other picks, nearby ones, near misses) sits in that line's submenu; the user's favourite spots
// (#268) a line each above the modes, their days in the submenu. SwiftBar nests with "--" per level.

import { bandWords, expiredWords } from '../core/avalanche.ts';
import { coverageLines } from '../core/coverage.ts';
import { baseWords } from '../core/day-facts.ts';
import { bestDay } from '../core/favourites.ts';
import { MODEL_LABELS, type Model } from '../core/open-meteo.ts';
import { snowfallAfter, snowfallAmount, snowfallHeaviest, snowfallRuns, snowfallStorm, stormWhen } from '../core/snow-alerts.ts';
import { MODE_ICON as ICON, MODE_NAME as NAME, dayLabel, daysLabel, localDate, timeLabel } from '../core/labels.ts';
import { type Best, bestPick } from '../core/precedence.ts';
import { type Confidence, DEFAULT_SCORING, MODES, type Mode, type Score, isAvalancheLine, isLevelReason } from '../core/scoring/index.ts';
import type { DayPicks, LatestView } from '../core/serve.ts';
import { stationLines } from '../core/stations.ts';

const ZONE = DEFAULT_SCORING.daytime.timeZone;
const WHEN = { format: (d: Date) => timeLabel(d.getTime(), ZONE) };

/**
 * A score worth going for: the same bar as a pick alert (`alerts.minScore` in config/scoring.json), so
 * the menu bar names a spot exactly when the phone would tell you about it. Passed in where it's used.
 */
export const WORTH_GOING_FROM = DEFAULT_SCORING.alerts.minScore;
const worthGoing = (s: Pick<Score, 'score'>, from: number) => s.score >= from;

/**
 * Confidence at a glance: a circle in green, yellow or red (ANSI, the only way SwiftBar colours part
 * of a line), filled when the score is worth going for. The word and why are in the pick's submenu
 * (every number says how sure it is).
 */
const ANSI: Record<Confidence, string> = { high: '\x1b[32m', medium: '\x1b[33m', low: '\x1b[31m' };
export function confidenceCircle(s: Pick<Score, 'confidence' | 'score'>, worthGoingFrom = WORTH_GOING_FROM): string {
  // Back to the default text colour only (39), so the best line's green carries on after the circle.
  return `${ANSI[s.confidence]}${worthGoing(s, worthGoingFrom) ? '●' : '○'}\x1b[39m`;
}

/**
 * Every line that opens a submenu gets an action of its own. SwiftBar 2.1.0–2.1.1 clears the action of
 * an actionless submenu parent when a refresh updates it, and the line stays disabled until SwiftBar
 * restarts (swiftbar/SwiftBar#512, #515; fixed in 2.1.2). Refreshing on click is harmless.
 */
export const OPENS_SUBMENU = 'refresh=true';

/**
 * Details and status lines, light and dark menus (#148): secondary, still readable. macOS `gray` sat too
 * close to the dark menu's background.
 */
const DETAIL = '#333333,#c8c8c8';

/**
 * A submenu line without an action is drawn disabled, faded whatever its colour (#148): every one gets
 * the same harmless action as a submenu parent, so the details read in full. Separators stay as they are.
 */
const readable = (line: string) => {
  if (!line.startsWith('--') || /^-+$/.test(line) || line.includes(OPENS_SUBMENU)) return line;
  return line.includes(' | ') ? `${line} ${OPENS_SUBMENU}` : `${line} | ${OPENS_SUBMENU}`;
};

/** The best pick's line: bold, with an arrow at the end, so the days stay aligned on the left. */
const BEST = { mark: ' ◀', font: 'Menlo-Bold' };
/**
 * The best line's text colour: bright green (ANSI 92), lighter than a high-confidence circle (32).
 * Basic ANSI codes only: SwiftBar's parser doesn't know full colour (48;2;r;g;b read as red text), and
 * a background band didn't look good. The circle sets its own colour, so the green comes back after it.
 */
const BEST_COLOUR = '\x1b[92m';
const highlight = (text: string) => `${BEST_COLOUR}${text.replace(/\x1b\[39m/g, BEST_COLOUR)}\x1b[0m`;

/** SwiftBar reads `|` as the start of a line's options. */
const clean = (s: string) => s.replace(/\|/g, '/');
const sub = (depth: number) => '--'.repeat(depth);
/** Why a score's safety notes aren't current, or null. */
type MarkOf = (s: Score) => string | null;
/**
 * What the view adds to a score's lines: why its safety notes aren't current (`mark`); a bulletin rating only
 * part of the spot's heights, on the avalanche line (`band`, #231); the snow at the base, a line of its own (`base`, #231);
 * the stations' readings, a line each (`measured`, #234).
 */
interface LineNotes {
  mark: MarkOf;
  band: (s: Score) => string | null;
  base: (s: Score) => string | null;
  measured: (s: Score) => string[];
}
const today = (now: number) => localDate(now, ZONE);
/** "Sat" from "Sat 5 Dec". */
const weekday = (date: string) => dayLabel(date).split(' ')[0]!;


/**
 * A score's reasons at `depth`, the avalanche line first as scoring put it; when it isn't current, the
 * reasons from the bulletin's level say why (`notes.mark`; `isLevelReason`: the safety note, or a rule the
 * level failed; ADR 0012: kept, marked not current). The avalanche line then says a band rated on part of
 * the spot's heights (`notes.band`, #231), alongside the mark, never in its place.
 * Then the confidence in words, and why when it isn't high; then the snow at the base, approximate (#231); then
 * each station's reading with its source and date (#234).
 */
function reasonLines(s: Score, notes: LineNotes, depth: number): string[] {
  const mark = notes.mark(s);
  const band = notes.band(s);
  const reasons = s.reasons.map((r, i) => {
    const marked = !!mark && isLevelReason(s, i);
    const text = `${sub(depth)}${clean(r)}${marked ? ` (${mark})` : ''}${band && isAvalancheLine(s, i) ? ` (${clean(band)})` : ''}`;
    return marked ? `${text} | color=${DETAIL}` : text;
  });
  const why = s.confidenceWhy ? `: ${clean(s.confidenceWhy)}` : '';
  const base = notes.base(s);
  return [
    ...reasons,
    `${sub(depth)}confidence ${s.confidence}${why} | color=${DETAIL}`,
    ...(base ? [`${sub(depth)}${clean(base)} | color=${DETAIL}`] : []),
    ...notes.measured(s).map((m) => `${sub(depth)}${clean(m)} | color=${DETAIL}`),
  ];
}

/** One pick as a line: name padded so the scores line up (Menlo), the score and its circle. */
const pickText = (name: string, width: number, s: Score, worthGoingFrom: number) =>
  `${name.padEnd(width)}  ${String(s.score).padStart(3)} ${confidenceCircle(s, worthGoingFrom)}`;
/** A pick line's options: Menlo so the columns line up, ANSI for the circle; it opens the reasons. */
const pickOptions = (font = 'Menlo') => `font=${font} size=13 ansi=true ${OPENS_SUBMENU}`;

/** A mode's day: one line with its best pick (or "nothing"), the rest in its submenu. */
function dayLines(
  day: DayPicks,
  mode: Mode,
  best: Best | null,
  names: (id: string) => string,
  width: number,
  notes: LineNotes,
  worthGoingFrom: number,
): string[] {
  const label = `${dayLabel(day.date).padEnd(10)}  `;
  const lead = day.picks.find((s) => s.spotId === day.best) ?? day.picks[0];
  const out: string[] = [];
  if (lead) {
    const isBest = best !== null && best.mode === mode && best.date === day.date && best.score.spotId === lead.spotId;
    const text = `${label}${pickText(names(lead.spotId), width, lead, worthGoingFrom)}`;
    out.push(isBest ? `${highlight(`${text}${BEST.mark}`)} | ${pickOptions(BEST.font)}` : `${text} | ${pickOptions()}`);
    out.push(...reasonLines(lead, notes, 1));
  } else {
    // Opens the near misses, when there are any.
    out.push(`${label}nothing worth going for | font=Menlo size=13 color=${DETAIL} ${OPENS_SUBMENU}`);
  }
  const others = day.picks.filter((s) => s !== lead);
  const nearby = day.nearby ?? [];
  if (lead && (others.length || nearby.length || day.nearMisses.length)) out.push('-----');
  for (const s of others) {
    out.push(`--${pickText(names(s.spotId), width, s, worthGoingFrom)} | ${pickOptions()}`);
    out.push(...reasonLines(s, notes, 2));
  }
  // The day trips when the top picks are far (#248): under a grey header, each as the other picks.
  if (nearby.length) out.push(`--Nearby | color=${DETAIL}`);
  for (const s of nearby) {
    out.push(`--${pickText(names(s.spotId), width, s, worthGoingFrom)} | ${pickOptions()}`);
    out.push(...reasonLines(s, notes, 2));
  }
  for (const s of day.nearMisses) {
    out.push(`--– ${names(s.spotId)} (${s.scoreIfAllowed}) out | color=${DETAIL} font=Menlo size=13 ${OPENS_SUBMENU}`);
    out.push(...reasonLines(s, notes, 2));
  }
  return out;
}

/** The snowfall line's colour, light and dark menus: the goggles' blue. */
const SNOW_COLOUR = '#2f6fb0,#7fb8e8';

/**
 * The big snowfalls coming (#97), one line per range above the modes: where, how much (the models'
 * range), when, over the forecast's whole storm (#196). Its submenu: the snowiest spot, each model's
 * figure, and the best pick per day after it, worded as the heads-up words them. Nothing when none is
 * coming, or from a Worker before #97.
 */
function snowfallLines(v: LatestView): string[] {
  const snow = v.snow ?? [];
  if (!snow.length) return [];
  const out = ['---'];
  for (const f of snow) {
    const st = snowfallStorm(f);
    out.push(`❄ ${clean(f.range)}   ${snowfallAmount(st)}   ${stormWhen(st)} | color=${SNOW_COLOUR} ${OPENS_SUBMENU}`);
    out.push(`--${clean(snowfallHeaviest(f, v.spotNames[f.spotId] ?? f.spotId))}`);
    // The short-range runs' count (#102), as the heads-up says it.
    const runs = snowfallRuns(v, f);
    if (runs) out.push(`--${runs}`);
    for (const [model, cm] of Object.entries(st.byModel)) {
      out.push(`--${MODEL_LABELS[model as Model] ?? model}: ${Math.round(cm!)} cm | color=${DETAIL} font=Menlo size=12`);
    }
    out.push('-----', ...snowfallAfter(v, st).map((l) => `--${clean(l)}`));
  }
  return out;
}

/**
 * Plan ahead (#144), under the snowfall lines: one line per range, likeliest first, opening on a short
 * summary (#148): the chance at its spot with the runs counted, the runs' range, when the ensemble was read. A grey line when nothing is likely; nothing at all
 * when there's no fresh plan ahead, or from a Worker before it.
 */
function planAheadLines(v: LatestView): string[] {
  const p = v.planAhead;
  if (!p) return [];
  const { minCm48h: bar, fromDay } = DEFAULT_SCORING.planAhead;
  const read = `ECMWF ensemble, read ${WHEN.format(new Date(p.at))}: a coarse outlook, chances and timing | color=${DETAIL}`;
  // Named from the first day it checked (day `fromDay` from the read), so it never contradicts a ❄ line above (#145 review).
  const first = new Date(Date.parse(`${localDate(Date.parse(p.at), ZONE)}T12:00:00Z`) + (fromDay - 1) * 86_400_000).toISOString().slice(0, 10);
  if (!p.windows.length) return ['---', `📅 Plan ahead: no ${bar}+ cm likely from ${dayLabel(first)} | color=${DETAIL} ${OPENS_SUBMENU}`, `--${read}`];
  const out = ['---', '📅 Plan ahead | size=14'];
  for (const w of p.windows) {
    out.push(`${clean(w.range)} · ${daysLabel(w.from, w.until)} · ${w.chancePct}% of ${bar}+ cm | ${OPENS_SUBMENU}`);
    out.push(
      `--At ${clean(v.spotNames[w.spotId] ?? w.spotId)}: ${w.chancePct}% of ${w.runs} runs bring ${bar}+ cm`,
      `--Most runs ${w.lo}–${w.hi} cm over the two days`,
      `--${read}`,
    );
  }
  return out;
}

/** A mode's name padded to the longest, so the day lines' scores line up (Menlo). */
const NAME_WIDTH = Math.max(...MODES.map((m) => NAME[m].length));

/**
 * Your spots (#268), after Plan ahead: one line per favourite in the view's order (the phone's), its best day from
 * today, its name, that day's score and circle and the mode's emoji, lined up with the mode lines. Its submenu: a
 * line per day, that day's best mode and score, the best day marked ◀ (never from an out-of-date run, nor when every
 * day is out); a day the spot is out of as a near miss. Each day opens on its reasons. Nothing when the user has no
 * favourite, or from a Worker before it.
 */
function favouriteLines(v: LatestView, from: string, names: (id: string) => string, width: number, notes: LineNotes, worthGoingFrom: number): string[] {
  const favourites = v.favourites ?? [];
  if (!favourites.length) return [];
  const out = ['---', '★ Your spots | size=14'];
  const outWords = (s: Score) => (s.scoreIfAllowed === null ? 'out' : `(${s.scoreIfAllowed}) out`);
  for (const f of favourites) {
    const days = f.days.filter((d) => d.date >= from);
    const best = bestDay({ days });
    if (!best) {
      out.push(`${''.padEnd(10)}  ${names(f.spotId)}  not scored in this run yet | color=${DETAIL} font=Menlo size=13`);
      continue;
    }
    const label = `${dayLabel(best.date).padEnd(10)}  `;
    const s = best.score;
    out.push(
      s.excluded
        ? `${label}– ${names(f.spotId)} ${outWords(s)} ${ICON[s.mode]} | color=${DETAIL} font=Menlo size=13 ${OPENS_SUBMENU}`
        : `${label}${pickText(names(f.spotId), width, s, worthGoingFrom)} ${ICON[s.mode]} | ${pickOptions()}`,
    );
    const marked = !v.outOfDate && !s.excluded;
    for (const d of days) {
      const day = dayLabel(d.date).padEnd(10);
      const mode = `${ICON[d.score.mode]} ${NAME[d.score.mode].padEnd(NAME_WIDTH)}`;
      out.push(
        d.score.excluded
          ? `--– ${day}  ${mode} ${outWords(d.score)} | color=${DETAIL} font=Menlo size=13 ${OPENS_SUBMENU}`
          : `--${day}  ${mode}  ${String(d.score.score).padStart(3)} ${confidenceCircle(d.score, worthGoingFrom)}${marked && d === best ? BEST.mark : ''} | ${pickOptions()}`,
      );
      out.push(...reasonLines(d.score, notes, 2));
    }
  }
  return out;
}

/** What goes after the title's `|`: the icon, when the plugin has one. */
const titleOptions = (icon: string | null, ansi = false) => {
  const options = [icon ? `image=${icon}` : '', ansi ? 'ansi=true' : ''].filter(Boolean).join(' ');
  return options ? ` | ${options}` : '';
};

/**
 * The whole plugin output. `source` says where the picks come from, shown in the menu; `icon` is the
 * menu bar icon as base64 PNG, or null to show text only; from `worthGoingFrom` a pick is worth going
 * for (named in the title, filled circle).
 */
export function renderMenu(v: LatestView, source: string, now: number, icon: string | null = null, worthGoingFrom = WORTH_GOING_FROM): string {
  // Days before today (Warsaw) are gone: never a pick for yesterday.
  const from = today(now);
  // Only the modes the Worker serves: one deployed before Piste (#106) has none, and its section stays out.
  const modes = MODES.filter((m) => v.modes[m] !== undefined);
  const days = Object.fromEntries(modes.map((m) => [m, v.modes[m].filter((d) => d.date >= from)])) as Record<Mode, DayPicks[]>;
  // An out-of-date run has no best pick (ADR 0012), whatever the view says.
  const best = v.outOfDate ? null : bestPick(days, worthGoingFrom);
  const stale = v.outOfDate ? `not current, run of ${WHEN.format(new Date(v.runAt))}` : null;
  // An ended bulletin first (#186), checked against this clock too: the menu bar shows a view for a while.
  const markOf: MarkOf = (s) => expiredWords(v.avalanche, s, now) ?? stale;
  const baseOf = (s: Score) => v.facts?.[s.spotId]?.[s.date]?.base;
  const notes: LineNotes = {
    mark: markOf,
    band: (s) => bandWords(v.avalanche, s),
    base: (s) => {
      const b = baseOf(s);
      return b ? baseWords(b) : null;
    },
    measured: (s) => stationLines(v.stations?.[s.spotId]),
  };
  const names = (id: string) => clean(v.spotNames[id] ?? id);
  // The picks', the nearby spots' (#248) and the favourites' (#268) names: every score line in a column.
  const width = Math.max(
    0,
    ...modes.flatMap((m) => days[m].flatMap((d) => [...d.picks, ...(d.nearby ?? [])].map((s) => [...names(s.spotId)].length))),
    ...(v.favourites ?? []).map((f) => [...names(f.spotId)].length),
  );
  const title = v.outOfDate
    ? `powdog ⚠ ${Math.floor(v.ageHours)} h`
    : best
      ? // No mode emoji next to the icon; the ◀ in the menu shows the mode. The spot is named only when
        // it's worth going (like the filled circle and a pick alert); otherwise day, score, circle.
        `${weekday(best.date)} · ${worthGoing(best.score, worthGoingFrom) ? `${names(best.score.spotId)} ` : ''}${best.score.score} ${confidenceCircle(best.score, worthGoingFrom)}`
      : 'powdog –';
  const lines = [`${title}${titleOptions(icon, !v.outOfDate && best !== null)}`, '---'];
  lines.push(`Run ${WHEN.format(new Date(v.runAt))} (Warsaw time), ${v.ageHours} h ago · ${source} | color=${DETAIL}`);
  if (v.outOfDate) lines.push('Out of date: the last run is over 8 h old. No pick is the best. | color=red');
  if (!v.homeBase) lines.push(`No home base: the drive doesn’t count (split, dog and piste days) | color=${DETAIL}`);
  lines.push(...snowfallLines(v));
  lines.push(...planAheadLines(v));
  lines.push(...favouriteLines(v, from, names, width, notes, worthGoingFrom));
  for (const mode of modes) {
    lines.push('---', `${ICON[mode]} ${NAME[mode]} | size=14`);
    if (!days[mode].length) lines.push(`nothing worth going for | color=${DETAIL}`);
    for (const day of days[mode]) lines.push(...dayLines(day, mode, best, names, width, notes, worthGoingFrom));
  }
  lines.push('---');
  if (v.problems.length) {
    lines.push(`Data problems (${v.problems.length}) | color=${DETAIL} ${OPENS_SUBMENU}`);
    for (const p of v.problems.slice(0, 40)) lines.push(`--${clean(p)}`);
  }
  // Known model gaps, apart: they're expected, not faults, so they don't count as problems (#98).
  const coverage = coverageLines(v.coverage ?? [], v.spotNames, ZONE);
  if (coverage.length) {
    lines.push(`Model coverage | color=${DETAIL} ${OPENS_SUBMENU}`);
    for (const c of coverage) lines.push(`--${clean(c)} | color=${DETAIL}`);
  }
  lines.push(`Refreshed ${WHEN.format(new Date(now))} | color=${DETAIL}`, 'Refresh | refresh=true');
  return lines.map(readable).join('\n');
}

/** What the menu bar shows when it can't get picks: a short title, the reason in the menu. */
export function renderProblem(reason: string, hint: string, icon: string | null = null): string {
  return [`powdog ⚠${titleOptions(icon)}`, '---', clean(reason), `${clean(hint)} | color=${DETAIL}`, '---', 'Refresh | refresh=true'].join('\n');
}
