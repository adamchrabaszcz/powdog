// The `spot_suggestions` table (#274, ADR 0023): which request issue the Worker filed for which user, for More's
// "Your suggestions" and the limits. Scoped by user; the spot's name only, never the credited name. Never logged.

/** A user's suggestion as More lists it. */
export interface StoredSuggestion {
  issue: number;
  name: string;
  /** ISO UTC. */
  createdAt: string;
}

const ADD = 'INSERT INTO spot_suggestions (id, user_id, issue_number, spot_name, created_at) VALUES (?1, ?2, ?3, ?4, ?5)';
const MINE = 'SELECT issue_number, spot_name, created_at FROM spot_suggestions WHERE user_id = ?1 ORDER BY created_at DESC, issue_number DESC LIMIT ?2';
const MINE_SINCE = 'SELECT COUNT(*) AS n FROM spot_suggestions WHERE user_id = ?1 AND created_at >= ?2';
const ALL_SINCE = 'SELECT COUNT(*) AS n FROM spot_suggestions WHERE created_at >= ?1';

/** How many of a user's suggestions More lists, newest first. */
export const SUGGESTIONS_SHOWN = 20;

/** Stores a filed request: only after GitHub made the issue. */
export async function addSuggestion(db: D1Database, userId: string, issue: number, name: string, now: number): Promise<void> {
  await db.prepare(ADD).bind(crypto.randomUUID(), userId, issue, name, new Date(now).toISOString()).run();
}

/** The user's suggestions, newest first, at most `limit`. */
export async function suggestionsOf(db: D1Database, userId: string, limit = SUGGESTIONS_SHOWN): Promise<StoredSuggestion[]> {
  const { results } = await db.prepare(MINE).bind(userId, limit).all<{ issue_number: number; spot_name: string; created_at: string }>();
  return results.map((r) => ({ issue: r.issue_number, name: r.spot_name, createdAt: r.created_at }));
}

/** The user's suggestions and everyone's since `since` (ISO UTC), for the limits. */
export async function suggestionsSince(db: D1Database, userId: string, since: string): Promise<{ mine: number; all: number }> {
  const mine = await db.prepare(MINE_SINCE).bind(userId, since).first<{ n: number }>();
  const all = await db.prepare(ALL_SINCE).bind(since).first<{ n: number }>();
  return { mine: mine?.n ?? 0, all: all?.n ?? 0 };
}
