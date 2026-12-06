// The phone page's first screen (#150): the big header, the snow coming in short, the best pick.
// Plain TypeScript, no I/O.

import { MODE_TITLE, dayLabel, daysLabel } from '../core/labels.ts';
import type { Best } from '../core/precedence.ts';
import { DEFAULT_SCORING, type Score } from '../core/scoring/index.ts';
import { type LatestView, OUT_OF_DATE_HOURS } from '../core/serve.ts';
import { snowfallAmount, snowfallDays } from '../core/snow-alerts.ts';
import { esc, logo } from './html.ts';

/** Worth going for: the same bar as a pick alert and the menu bar's filled circle. */
export const WORTH_GOING_FROM = DEFAULT_SCORING.alerts.minScore;

/** The best pick's card: where, when, how sure, and why. */
function bestCard(best: Best, v: LatestView): string {
  const s: Score = best.score;
  const name = esc(v.spotNames[s.spotId] ?? s.spotId);
  const worth = s.score >= WORTH_GOING_FROM ? 'Worth going' : `Under ${WORTH_GOING_FROM}: not worth a trip yet`;
  const reasons = s.reasons.map((r) => `<li>${esc(r)}</li>`).join('');
  // The confidence word is in the top line; here only why it isn't high, as the design has it.
  const why = s.confidenceWhy ? `<li class="muted">${esc(s.confidenceWhy)}</li>` : '';
  return `<article class="card best">
<p class="kicker"><span>Best · ${esc(dayLabel(best.date))} · ${esc(MODE_TITLE[best.mode])}</span><span class="conf ${s.confidence}">${s.confidence} confidence</span></p>
<div class="headline"><h1>${name}</h1><span class="score">${s.score}</span></div>
<p class="muted">${worth}</p>
<ul class="reasons">${reasons}${why}</ul>
</article>`;
}

/** No best pick: none worth showing, or an out-of-date run, which never has one (ADR 0012). */
const noBestCard = (v: LatestView) =>
  `<article class="card best"><h1>${v.outOfDate ? 'No current pick' : 'Nothing to pick'}</h1><p class="muted">${
    v.outOfDate ? `The last run is over ${OUT_OF_DATE_HOURS} h old: no pick is shown as the best.` : 'No spot scores for today or tomorrow.'
  }</p></article>`;

/** The snow mark, in the snow colour (the menu bar's ❄, drawn so it looks the same on every phone). */
const SNOWFLAKE =
  '<svg class="flake" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 2v20M4.9 7l14.2 10M4.9 17L19.1 7"/></svg>';

/** The snow coming, in short: the ❄ snowfalls (days 1–3), then the likeliest plan-ahead windows; it leads to the Snow screen (#154). */
function snowTeaser(v: LatestView): string {
  const bar = DEFAULT_SCORING.planAhead.minCm48h;
  const lines = [
    ...(v.snow ?? []).slice(0, 2).map((f) => `<li><b>${esc(f.range)}</b> ${esc(snowfallAmount(f))} · ${esc(snowfallDays(f))}</li>`),
    ...(v.planAhead?.windows ?? [])
      .slice(0, 2)
      .map((w) => `<li><b>${esc(w.range)}</b> ${w.chancePct}% of ${bar}+ cm, most runs ${w.lo}–${w.hi} cm · ${esc(daysLabel(w.from, w.until))}</li>`),
  ];
  if (!lines.length) return '';
  // The mark on the left, the heading and the lines beside it, as in the design.
  // No aria-label: on a link it would replace the name, and screen readers would skip the lines (#164 review).
  return `<a class="card snow" href="#snow">${SNOWFLAKE}<div><h2>Snow coming</h2><ul>${lines.join('')}</ul></div><span class="go" aria-hidden="true">›</span></a>`;
}

export function bestScreen(v: LatestView, best: Best | null): string {
  const notes = [
    v.outOfDate ? `<p class="warn">Out of date: the last run is over ${OUT_OF_DATE_HOURS} h old. No pick is the best.</p>` : '',
    v.homeBase ? '' : '<p class="muted">No home base: the drive doesn’t count (dog and piste days).</p>',
  ].join('');
  // The big header folds into the top bar as this screen scrolls up; the snow coming sits above the best
  // pick, where a phone shows it without scrolling (#162).
  return `<section class="screen" id="best" aria-label="Best"><div class="content">
<div class="hero">${logo(96)}<span class="name">powdog</span></div>
${notes}${snowTeaser(v)}${best ? bestCard(best, v) : noBestCard(v)}
</div></section>`;
}
