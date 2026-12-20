// A user's favourite spots (#268): each one's best mode per scored day, for the phone page's Your spots and the
// menu bar's section, the change a star sends, checked, and a spot's scored days, shared with a spot's page (#230).
// Plain TypeScript, no I/O.

import { MODES, type Ranking, type Score, betterSide } from './scoring/index.ts';
import type { Spot } from './spots.ts';

/**
 * One scored day of a spot: its score per mode that has one that day, best first (`betterSide`, the ranking's
 * order): the modes it isn't out of by score, then those it's out of by the score they could have had, none last;
 * ties in `MODES` order. Excluded ones kept.
 */
export interface SpotDayScores {
  date: string;
  scores: Score[];
}

/** Every date the ranking scored a spot in any mode, in date order, its modes best first (`SpotDayScores`). */
export function spotDays(ranked: Ranking, spotId: string): SpotDayScores[] {
  const dates = [...new Set(MODES.flatMap((m) => Object.keys(ranked[m] ?? {})))].sort();
  return dates.flatMap((date): SpotDayScores[] => {
    // A stable sort: ties keep MODES order.
    const scores = MODES.flatMap((m) => ranked[m]?.[date]?.filter((x) => x.spotId === spotId) ?? []).sort(betterSide);
    return scores.length ? [{ date, scores }] : [];
  });
}

/** A favourite spot's day: the score of its best mode that day, as a spot's page orders them (excluded kept). */
export interface FavouriteDay {
  date: string;
  score: Score;
}

/** A favourite spot (#268): its best mode's score on each day the run scored it, from today, in date order. */
export interface FavouriteSpot {
  spotId: string;
  days: FavouriteDay[];
}

/** A star tapped on the page (#268): which spot, and whether it's now a favourite. */
export interface FavouriteChange {
  spotId: string;
  favourite: boolean;
}

/**
 * A change sent from the page, checked strictly: exactly `{"spotId": string, "favourite": boolean}`, else null.
 * Whether the id is a catalogue spot is the caller's check, against the catalogue it serves.
 */
export function parseFavouriteChange(body: unknown): FavouriteChange | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.length !== 2 || !keys.includes('spotId') || !keys.includes('favourite')) return null;
  const { spotId, favourite } = body as Record<string, unknown>;
  if (typeof spotId !== 'string' || !spotId || typeof favourite !== 'boolean') return null;
  return { spotId, favourite };
}

/** A favourite's best day: the best of its days by the ranking's order (`betterSide`), the earliest on a tie; null with none. */
export function bestDay(f: Pick<FavouriteSpot, 'days'>): FavouriteDay | null {
  return f.days.reduce<FavouriteDay | null>((best, d) => (best === null || betterSide(d.score, best.score) < 0 ? d : best), null);
}

/**
 * The user's favourites that are catalogue spots, each with its best mode per day from `from` (`spotDays`); ids not
 * in the catalogue are left out. Ordered by their best day (`bestDay`, `betterSide`), those with no day last, ties
 * in the catalogue's order: the one order the phone page and the menu bar show them in.
 */
export function favouriteSpots(ranked: Ranking, favourites: readonly string[], spots: readonly Pick<Spot, 'id'>[], from: string): FavouriteSpot[] {
  const wanted = new Set(favourites);
  const found = spots
    .filter((s) => wanted.has(s.id))
    .map((s): FavouriteSpot => ({
      spotId: s.id,
      days: spotDays(ranked, s.id)
        .filter((d) => d.date >= from)
        .map((d) => ({ date: d.date, score: d.scores[0]! })),
    }));
  // A stable sort: ties, and the spots with no day, keep the catalogue's order.
  return found
    .map((f) => ({ f, best: bestDay(f) }))
    .sort((a, b) => (a.best && b.best ? betterSide(a.best.score, b.best.score) : Number(a.best === null) - Number(b.best === null)))
    .map(({ f }) => f);
}
