// The picks as text for a terminal: per mode, per day, the top spots with their reasons.
// Every number says where it comes from (AGENTS.md): the header names the source and what's missing.

import { type Coverage, coverageLines } from '../coverage.ts';
import { type DayFactsTable, baseWords } from '../day-facts.ts';
import { daysLabel } from '../labels.ts';
import type { LiftStatusTable } from '../lift-status.ts';
import type { SnowWindow } from '../plan-ahead.ts';
import { DEFAULT_SCORING, type Mode, type Ranking, type Score } from '../scoring/index.ts';
import { type StationNotes, stationLines } from '../stations.ts';
import { summariseProblems, whyNothing } from './summary.ts';

export interface PicksReport {
  /** When the data was fetched, ISO UTC. */
  generatedAt: string;
  spotNames: Record<string, string>;
  /** mode → date → ranked scores. */
  ranked: Ranking;
  problems: string[];
  /** Known model gaps, apart from the problems (#98). */
  coverage: Coverage[];
  top: number;
  /** Whether a home base was given, so dog mode could limit the drive (#43). */
  homeBase: boolean;
  /** Plan ahead (#142): the likely snow windows 4–15 days out; null when the ensemble couldn't be read; absent: not asked for. */
  planAhead?: SnowWindow[] | null;
  /** Each spot's day as numbers (#176), for the phone page's icons; `picks()` always fills it. */
  facts?: DayFactsTable;
  /** The stations' readings per spot and height, and whether each anchors our snowpack (#234); absent: none usable. */
  stations?: StationNotes;
  /** Each mapped resort's open status that's current enough to use (#252, ADR 0018); absent: none. */
  liftStatus?: LiftStatusTable;
  /**
   * For the nearby line (#248): the estimated drive per spot from the home base, hours, and the limit from the
   * settings `picks()` ran with (`nearby.maxDriveHours`); absent without a home base.
   */
  nearby?: { driveHours: Record<string, number>; maxDriveHours: number };
}

const MODE_TITLES: Record<Mode, string> = { lift: 'LIFT POWDER', splitboard: 'SPLITBOARD', dog: 'SPLITBOARD WITH THE DOG', piste: 'PISTE' };
const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayLabel = (date: string) => DAY.format(new Date(`${date}T12:00:00Z`));

/** How many reasons to show after the avalanche note. */
const REASONS = 3;

export function formatPicks(r: PicksReport): string {
  const out: string[] = [
    `powdog picks · ${r.generatedAt.slice(0, 16).replace('T', ' ')} UTC · Open-Meteo (ECMWF, GFS, ICON-D2) · ${Object.keys(r.spotNames).length} spots`,
    'Avalanche levels are not read yet (step 2): where a bulletin exists, check it yourself before going.',
    r.homeBase
      ? 'Drive times are estimates from your home base (straight line, not a route).'
      : 'No home base set: the drive doesn’t count (split, dog and piste days).',
  ];
  for (const mode of Object.keys(MODE_TITLES) as Mode[]) {
    out.push('', MODE_TITLES[mode]);
    for (const [date, scores] of Object.entries(r.ranked[mode] ?? {})) {
      out.push(`  ${dayLabel(date)}`);
      const best = scores.filter((s) => !s.excluded).slice(0, r.top);
      if (best.length === 0) {
        const why = whyNothing(scores.filter((s) => s.excluded).map((s) => s.reasons[0] ?? ''));
        out.push(`    nothing worth going for${why.length ? `: mostly ${why.join('; ')}` : ''}`);
      }
      best.forEach((s, i) => {
        out.push(line(i + 1, s, r.spotNames));
        // The snow at the base under each pick, approximate (#231); no bulletins read here, so no band words.
        const base = r.facts?.[s.spotId]?.[date]?.base;
        if (base) out.push(`       ${baseWords(base)}`);
        // Then each station's reading, with its source and date (#234).
        for (const n of stationLines(r.stations?.[s.spotId])) out.push(`       ${n}`);
      });
      nearMisses(scores, r.top - best.length).forEach((s) => out.push(missLine(s, r.spotNames)));
      // The day trips when the top picks are far (#248): one line, the same choice as the Worker's view, each
      // score with how sure it is.
      const nearby = r.nearby ? nearbyPicks(scores, best, r.nearby.driveHours, r.nearby.maxDriveHours, r.top) : [];
      if (nearby.length) out.push(`    Nearby:  ${nearby.map((s) => `${r.spotNames[s.spotId] ?? s.spotId} ${s.score} (${s.confidence})`).join(' · ')}`);
    }
  }
  if (r.planAhead !== undefined) out.push('', ...planAheadLines(r.planAhead, r.spotNames));
  const coverage = coverageLines(r.coverage, r.spotNames, DEFAULT_SCORING.daytime.timeZone);
  if (coverage.length) out.push('', 'MODEL COVERAGE', ...coverage.map((c) => `  ${c}`));
  if (r.problems.length) {
    out.push('', `DATA PROBLEMS (${r.problems.length})`, ...summariseProblems(r.problems).map((p) => `  ${p}`));
  }
  return out.join('\n');
}

/**
 * Plan ahead (#142): one line per range, the likeliest first, saying it's a chance from a coarse
 * ensemble, with the bar and the runs' middle 80% so every number says where it comes from.
 */
export function planAheadLines(windows: SnowWindow[] | null, names: Record<string, string>, s = DEFAULT_SCORING): string[] {
  const p = s.planAhead;
  // The ensemble's last day ends at 12:00 UTC: the last complete one is the day before.
  const head = `PLAN AHEAD · days ${p.fromDay}–${p.days - 1} · ECMWF ensemble, a coarse outlook: chances and timing, amounts often run low in the mountains`;
  if (windows === null) return [head, '  the ensemble couldn’t be read this time (see data problems)'];
  if (windows.length === 0) return [head, `  nothing likely: no range has a ${p.minChancePct}%+ chance of ${p.minCm48h}+ cm in two days`];
  return [
    head,
    ...windows.map(
      (w) => `  ${w.range} · ${daysLabel(w.from, w.until)}: ${w.chancePct}% chance of ${p.minCm48h}+ cm at ${names[w.spotId] ?? w.spotId} (most runs ${w.lo}–${w.hi} cm, of ${w.runs})`,
    ),
  ];
}

/**
 * The closest spots that dropped out, to fill a short list (#54): fewest failed rules first, then the
 * highest score without them; never one excluded for a fact (dogs banned, no lifts).
 */
export function nearMisses(scores: Score[], count: number): Score[] {
  if (count <= 0) return [];
  return scores
    .filter((s) => s.excluded && s.scoreIfAllowed !== null)
    .sort((a, b) => a.failedRules - b.failedRules || b.scoreIfAllowed! - a.scoreIfAllowed!)
    .slice(0, count);
}

/**
 * Nearby (#248): when a top pick is a long drive away (beyond `maxHours`, or not in the table), the best
 * spots within `maxHours` of the home base (inclusive) that aren't top picks and aren't out, in ranking
 * order, at most `count`; so day-trip spots show when the top picks are far-away glaciers. None without a
 * drive table, and none when every pick is already within reach. A spot missing from the table isn't nearby.
 */
export function nearbyPicks(scores: Score[], picks: Score[], driveHours: Record<string, number> | null | undefined, maxHours: number, count: number): Score[] {
  if (!driveHours || count <= 0) return [];
  const within = (id: string) => driveHours[id] !== undefined && driveHours[id] <= maxHours;
  if (picks.every((p) => within(p.spotId))) return [];
  const top = new Set(picks.map((p) => p.spotId));
  return scores.filter((s) => !s.excluded && !top.has(s.spotId) && within(s.spotId)).slice(0, count);
}

/**
 * A dropped-out spot: its score without the failed rules in brackets, then every rule it failed
 * (#56 review: the number says where it comes from), the safety notes and why confidence is lower.
 */
function missLine(s: Score, names: Record<string, string>): string {
  const name = (names[s.spotId] ?? s.spotId).padEnd(26);
  const failed = s.reasons.slice(0, s.failedRules).join('; ');
  const rest = [...s.reasons.slice(s.failedRules), ...(s.confidenceWhy ? [s.confidenceWhy] : [])];
  return `    –  ${name}${`(${s.scoreIfAllowed})`.padStart(4)}  ${s.confidence.padEnd(6)}  ${['out: ' + failed, ...rest].join(' · ')}`;
}

function line(n: number, s: Score, names: Record<string, string>): string {
  const [note, ...rest] = s.reasons;
  const name = (names[s.spotId] ?? s.spotId).padEnd(26);
  // Why confidence is lower always shows, whatever the reasons cut-off (#40).
  const why = s.confidenceWhy ? [s.confidenceWhy] : [];
  return `    ${n}. ${name} ${String(s.score).padStart(3)}  ${s.confidence.padEnd(6)}  ${[note, ...rest.slice(0, REASONS), ...why].join(' · ')}`;
}
