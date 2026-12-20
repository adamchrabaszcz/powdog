// A score in detail, as the phone page opens it (#155, #225): its reasons with an icon each, marked when the
// bulletin has ended or the run is out of date, why a near miss is out, and a mode's score as a row. Shared by the
// mode screens, a spot's page (#230) and Your spots (#268). Plain TypeScript, no I/O.

import { expiredWords } from '../core/avalanche.ts';
import { MODE_NAME, timeLabel } from '../core/labels.ts';
import { type Score, TOP_DEPTH_WORDS, isLevelReason } from '../core/scoring/index.ts';
import { type LatestView, OUT_OF_DATE_HOURS } from '../core/serve.ts';
import { measuredWords } from '../core/stations.ts';
import { ZONE, esc } from './html.ts';
import {
  type Line,
  bottomLine,
  bulletinNote,
  chipRow,
  chipsFor,
  confidenceDots,
  gauge,
  groupedLines,
  hasTopLine,
  icon,
  levelMark,
  liftBlock,
  problemRow,
  readingNotes,
  reasonIconOf,
  reasonOrder,
} from './visuals.ts';

/** What a score's detail reads from the view: the tables of its spot, and whether the run is out of date. */
export type DetailView = Pick<LatestView, 'facts' | 'driveHours' | 'avalanche' | 'stations' | 'liftStatus' | 'outOfDate'>;

/** Why the run's safety notes aren't current, "run of Mon 11:17", when it's out of date; null when it isn't. */
export const staleWords = (v: Pick<LatestView, 'outOfDate' | 'runAt'>) => (v.outOfDate ? `run of ${timeLabel(Date.parse(v.runAt), ZONE)}` : null);

/** The warning over a screen of scores from an out-of-date run, as the menu bar warns; empty when it's current. */
export const outOfDateWarn = (v: Pick<LatestView, 'outOfDate'>) =>
  v.outOfDate ? `<p class="warn">Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old. No pick is the best, and the safety notes aren’t current.</p>` : '';

/**
 * The mark of a reason from the bulletin's level (`isLevelReason`, ADR 0012): its bulletin has ended (#186), else the run is out of date;
 * null when it's current.
 */
export const noteMark = (s: Score, v: DetailView, stale: string | null) => expiredWords(v.avalanche, s) ?? (stale && `not current, ${stale}`);

/**
 * A reason; one from the bulletin's level (the safety note, or a rule it failed) marked with why it isn't current (`noteMark`);
 * the avalanche line then says a band rated on part of the spot's heights, or without a level links the bulletins (`bulletinNote`, #222, #231).
 */
export const reasonText = (s: Score, i: number, mark: string | null, v: DetailView) =>
  `${mark && isLevelReason(s, i) ? `${esc(s.reasons[i]!)} <span class="muted">(${esc(mark)})</span>` : esc(s.reasons[i]!)}${bulletinNote(s, i, v)}`;

/**
 * A score's reasons, an icon each (#174), marked as the menu bar marks them on an out-of-date run: the snow at
 * the top and right after it the bottom's (#241, `reasonOrder`, `bottomLine`), then the rest, then why
 * confidence isn't high, then the stations' readings that don't anchor, with their source and date, muted
 * (#234, `readingNotes`). As lines, without what's open at the resort (`liftBlock`), so a spot's page can tell the
 * day's lines from a mode's own (#230).
 */
export function reasonLines(s: Score, v: DetailView, mark: string | null, from = 0): Line[] {
  const bottom = bottomLine(s, v);
  const top = hasTopLine(s);
  const lines = reasonOrder(s).flatMap((i): Line[] => {
    if (i < from) return [];
    // A rule that put it out leads the card, above the groups (#255 review).
    const line: Line = { kind: reasonIconOf(s, i), html: reasonText(s, i, mark, v), ...(i < s.failedRules && { lead: true }) };
    return bottom && TOP_DEPTH_WORDS.test(s.reasons[i]!) ? [line, { kind: 'base', html: esc(bottom) }] : [line];
  });
  // No top line (piste, a run from before #241): the bottom's after the reasons (#242 review).
  if (bottom && !top) lines.push({ kind: 'base', html: esc(bottom) });
  if (s.confidenceWhy) lines.push({ kind: 'dot', html: `${s.confidence} confidence: ${esc(s.confidenceWhy)}`, cls: 'muted' });
  for (const n of readingNotes(s, v, { top, bottom: bottom !== null })) lines.push({ kind: 'stake', html: esc(measuredWords(n)), ...(!n.anchored && { cls: 'muted' }) });
  return lines;
}

/**
 * A score's reasons (`reasonLines`) listed in groups (#255, `groupedLines`): safety, snow, weather, the lifts (what's
 * open at the resort, #252, `liftBlock`, ends them), the rest.
 */
export const reasonList = (s: Score, v: DetailView, mark: string | null, from = 0) => groupedLines(reasonLines(s, v, mark, from), liftBlock(s, v));

/**
 * An other spot or a near miss, opened (#225): what the lead shows, its day as icons, the bulletin's problems
 * and its reasons with an icon each, from `from`. The row's summary stays one line.
 */
export const opened = (s: Score, v: DetailView, mark: string | null, from = 0) => `${chipRow(chipsFor(s, v))}${problemRow(s, v)}${reasonList(s, v, mark, from)}`;

/** Why a near miss is out, in its row (#175 feedback): every rule that put it out, each marked as its reason is. */
export function outWhy(s: Score, v: DetailView, mark: string | null): string {
  const why = s.reasons.slice(0, s.failedRules).map((_, i) => reasonText(s, i, mark, v)).join(' · ');
  return `<span class="muted outwhy">out: ${why}</span>`;
}

/**
 * A mode's score as a row (#268), one look wherever a row names a mode: its icon and name, how sure, the gauge
 * (stale when the run is out of date). A mode the spot is out of: pale as a near miss, a pale gauge to the score it
 * could have had (none when a fact put it out), and why it's out. With a `day` in front (Your spots): the day and its
 * avalanche level (`levelMark`) lead, and out is said in one word, the row staying one line; `best` marks it "Best".
 * The row's content only: the caller wraps it (`row scored`, `out` when excluded).
 */
export function scoreRow(s: Score, v: DetailView, stale: string | null, opts: { day?: string; best?: boolean } = {}): string {
  const lead = opts.day === undefined ? '' : `<span class="when">${esc(opts.day)}</span>${levelMark(s, v)}`;
  const sure = s.excluded ? (opts.day === undefined ? '' : ' <span class="muted">out</span>') : ` ${confidenceDots(s.confidence)}`;
  const mode = `<span class="modeline">${lead}${icon(s.mode, 18)}${MODE_NAME[s.mode]}${sure}${opts.best ? ' <b class="chip">Best</b>' : ''}</span>`;
  const why = s.excluded && opts.day === undefined ? outWhy(s, v, noteMark(s, v, stale)) : '';
  const g = s.excluded ? (s.scoreIfAllowed === null ? '' : gauge(s.scoreIfAllowed, 40, stale !== null, true)) : gauge(s.score, 40, stale !== null);
  return `<span class="sname">${mode}${why}</span>${g}`;
}
