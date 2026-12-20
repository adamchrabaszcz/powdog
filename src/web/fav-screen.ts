// The phone page's Your spots (#268): a card per favourite spot in the mode cards' look, its best upcoming day
// leading, then a score row per day, the head and each row a link to the spot's page. Plain TypeScript, no I/O.

import { type FavouriteSpot, bestDay } from '../core/favourites.ts';
import { MODE_NAME, dayLabel } from '../core/labels.ts';
import type { LatestView } from '../core/serve.ts';
import { esc } from './html.ts';
import { outOfDateWarn, scoreRow, staleWords } from './score-detail.ts';
import { chipRow, chipsFor, confidenceDots, gauge, icon } from './visuals.ts';

/** Said when the user has no favourite yet: how to add one, and where every spot is listed. */
const EMPTY = '<p class="card muted">No spots yet: tap ☆ on any spot to add it. <a href="#more">More ›</a></p>';

/**
 * A favourite as a card (no star on it, nothing opening in place): its head a link to its page at its best day, each
 * day's row a link to the page at that day, `?from=fav` so the page's back link returns here (#276). Its best upcoming day leads
 * (`bestDay`) with the day and that day's best mode, how sure, the spot's name big with its gauge, and the day as
 * icons; then a row per day from today (`scoreRow`), its day and avalanche level first, the best marked "Best" as on
 * the mode screens: never from an out-of-date run, and not when every day is out. A spot with no day scored says so.
 */
function favCard(f: FavouriteSpot, v: LatestView, stale: string | null, today: string): string {
  const name = esc(v.spotNames[f.spotId] ?? f.spotId);
  const to = (date?: string) => `/app/spot/${esc(encodeURIComponent(f.spotId))}?from=fav${date ? `#${date}` : ''}`;
  const days = f.days.filter((d) => d.date >= today);
  const best = bestDay({ days });
  if (!best) return `<div class="card day spotcard"><a class="cardlink" href="${to()}"><span class="headline"><span><b class="spot">${name}</b></span></span><span class="nothing muted">Not scored in this run yet.</span></a></div>`;
  const s = best.score;
  const marked = !v.outOfDate && !s.excluded;
  const g = s.excluded ? (s.scoreIfAllowed === null ? '' : gauge(s.scoreIfAllowed, 72, v.outOfDate, true)) : gauge(s.score, 72, v.outOfDate);
  const head =
    `<span class="kicker"><span class="modeline">${esc(dayLabel(best.date))} · ${icon(s.mode, 16)}${MODE_NAME[s.mode]}</span>${s.excluded ? '' : confidenceDots(s.confidence)}</span>` +
    `<span class="headline"><span><b class="spot">${name}</b></span>${g}</span>${chipRow(chipsFor(s, v))}`;
  const rows = days.map(
    (d) => `<a class="row scored${d.score.excluded ? ' out' : ''}" href="${to(d.date)}">${scoreRow(d.score, v, stale, { day: dayLabel(d.date).split(' ')[0]!, best: marked && d === best })}</a>`,
  );
  return `<div class="card day spotcard"><a class="cardlink" href="${to(best.date)}">${head}</a><div class="sub">${rows.join('')}</div></div>`;
}

/** Your spots (#268): its title, the out-of-date warning as on the mode screens, a card per favourite, best upcoming first. */
export function favScreen(v: LatestView, today: string): string {
  const stale = staleWords(v);
  const favourites = v.favourites ?? [];
  const cards = favourites.length ? favourites.map((f) => favCard(f, v, stale, today)).join('\n') : EMPTY;
  return `<section class="screen" id="fav" aria-label="Your spots"><div class="content">
<h2 class="title">${icon('star', 22)}Your spots</h2>${outOfDateWarn(v)}
${cards}
</div></section>`;
}
