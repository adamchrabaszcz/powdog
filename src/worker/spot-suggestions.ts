// The `spot_suggestions` table (#274, ADR 0023): which request issue the Worker filed for which user, for More's
// "Your suggestions" and the limits. A row is reserved before GitHub is asked, by one statement that checks the
// limits, so requests at once can't pass them together; filed, it gets its issue's number; GitHub failing, it's
// deleted. Scoped by user; the spot's name only, never the credited name. Never logged.

import type { SuggestLimits } from '../core/spot-suggestion.ts';

/** A user's suggestion as More lists it. */
export interface StoredSuggestion {
  issue: number;
  name: string;
  /** ISO UTC. */
  createdAt: string;
}

// The limits' counts and the insert in one statement: D1 runs it whole, so no other request counts in between.
const RESERVE =
  'INSERT INTO spot_suggestions (id, user_id, issue_number, spot_name, created_at) SELECT ?1, ?2, NULL, ?3, ?4 ' +
  'WHERE (SELECT COUNT(*) FROM spot_suggestions WHERE user_id = ?2 AND created_at >= ?5) < ?6 ' +
  'AND (SELECT COUNT(*) FROM spot_suggestions WHERE created_at >= ?5) < ?7';
const FILED = 'UPDATE spot_suggestions SET issue_number = ?2 WHERE id = ?1';
const DROP = 'DELETE FROM spot_suggestions WHERE id = ?1';
const MINE =
  'SELECT issue_number, spot_name, created_at FROM spot_suggestions WHERE user_id = ?1 AND issue_number IS NOT NULL ORDER BY created_at DESC, issue_number DESC LIMIT ?2';
const MINE_SINCE = 'SELECT COUNT(*) AS n FROM spot_suggestions WHERE user_id = ?1 AND created_at >= ?2';
const ALL_SINCE = 'SELECT COUNT(*) AS n FROM spot_suggestions WHERE created_at >= ?1';

/** How many of a user's suggestions More lists, newest first. */
export const SUGGESTIONS_SHOWN = 20;

/**
 * Reserves a pending row while the user's and everyone's suggestions since `since` (ISO UTC, pending ones too) are
 * under the limits: its id, or null when a limit is reached and nothing was written.
 */
export async function reserveSuggestion(db: D1Database, userId: string, name: string, now: number, since: string, limits: SuggestLimits): Promise<string | null> {
  const id = crypto.randomUUID();
  const { meta } = await db.prepare(RESERVE).bind(id, userId, name, new Date(now).toISOString(), since, limits.perUserPerDay, limits.perDay).run();
  return meta.changes === 1 ? id : null;
}

/** A reserved row's issue, once GitHub answered 201. */
export async function fileSuggestion(db: D1Database, id: string, issue: number): Promise<void> {
  await db.prepare(FILED).bind(id, issue).run();
}

/** Deletes a reserved row GitHub didn't file, so it no longer counts. */
export async function dropSuggestion(db: D1Database, id: string): Promise<void> {
  await db.prepare(DROP).bind(id).run();
}

/** The user's filed suggestions (never a pending one), newest first, at most `limit`. */
export async function suggestionsOf(db: D1Database, userId: string, limit = SUGGESTIONS_SHOWN): Promise<StoredSuggestion[]> {
  const { results } = await db.prepare(MINE).bind(userId, limit).all<{ issue_number: number; spot_name: string; created_at: string }>();
  return results.map((r) => ({ issue: r.issue_number, name: r.spot_name, createdAt: r.created_at }));
}

/** The user's suggestions and everyone's since `since` (ISO UTC), pending ones too: which limit a refused reservation hit. */
export async function suggestionsSince(db: D1Database, userId: string, since: string): Promise<{ mine: number; all: number }> {
  const mine = await db.prepare(MINE_SINCE).bind(userId, since).first<{ n: number }>();
  const all = await db.prepare(ALL_SINCE).bind(since).first<{ n: number }>();
  return { mine: mine?.n ?? 0, all: all?.n ?? 0 };
}
