// The picks as text for a terminal: per mode, per day, the top spots with their reasons.
// Every number says where it comes from (AGENTS.md): the header names the source and what's missing.

import { type Coverage, coverageLines } from '../coverage.ts';
import { DEFAULT_SCORING, type Mode, type Ranking, type Score } from '../scoring/index.ts';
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
      : 'No home base set: the drive doesn’t count (dog and piste days).',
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
      best.forEach((s, i) => out.push(line(i + 1, s, r.spotNames)));
      nearMisses(scores, r.top - best.length).forEach((s) => out.push(missLine(s, r.spotNames)));
    }
  }
  const coverage = coverageLines(r.coverage, r.spotNames, DEFAULT_SCORING.daytime.timeZone);
  if (coverage.length) out.push('', 'MODEL COVERAGE', ...coverage.map((c) => `  ${c}`));
  if (r.problems.length) {
    out.push('', `DATA PROBLEMS (${r.problems.length})`, ...summariseProblems(r.problems).map((p) => `  ${p}`));
  }
  return out.join('\n');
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
