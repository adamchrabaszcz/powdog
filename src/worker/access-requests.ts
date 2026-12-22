// Requests for access in D1 (#270, ADR 0020): the `access_requests` table, and the two facts about users the
// form and the admin's page need. Personal data: an email is never logged, and a request is deleted once decided.

import type { AccessRequest } from '../core/access-request.ts';

const INSERT = 'INSERT INTO access_requests (id, email, created_at) VALUES (?1, ?2, ?3) ON CONFLICT (email) DO NOTHING';
const SINCE = 'SELECT COUNT(*) AS n FROM access_requests WHERE created_at > ?1';
const WAITING = 'SELECT COUNT(*) AS n FROM access_requests';
const IS_WAITING = 'SELECT 1 AS found FROM access_requests WHERE email = ?1';
const LIST = 'SELECT id, email, created_at FROM access_requests ORDER BY created_at, id';
const GET = 'SELECT id, email, created_at FROM access_requests WHERE id = ?1';
const DELETE = 'DELETE FROM access_requests WHERE id = ?1';
// Access gives the email as the person typed it; the form's is lowercased.
const IS_USER = 'SELECT 1 AS found FROM users WHERE lower(email) = ?1';
const USERS = 'SELECT COUNT(*) AS n FROM users';

interface Row {
  id: string;
  email: string;
  created_at: string;
}

const toRequest = (r: Row): AccessRequest => ({ id: r.id, email: r.email, createdAt: r.created_at });

const count = async (db: D1Database, sql: string, ...values: unknown[]) => (await db.prepare(sql).bind(...values).first<{ n: number }>())?.n ?? 0;

/** Stores a request for a normalised email; whether a row was added (false: that email was already waiting). */
export async function addRequest(db: D1Database, email: string, now: number): Promise<boolean> {
  const res = await db.prepare(INSERT).bind(crypto.randomUUID(), email, new Date(now).toISOString()).run();
  return (res.meta.changes ?? 0) > 0;
}

/** Requests made in the hour before `now`, still stored. */
export const requestsLastHour = (db: D1Database, now: number) => count(db, SINCE, new Date(now - 3_600_000).toISOString());

/** Requests waiting for the admin. */
export const waitingRequests = (db: D1Database) => count(db, WAITING);

/** Whether this normalised email is already waiting. */
export const isWaiting = async (db: D1Database, email: string) => (await db.prepare(IS_WAITING).bind(email).first()) !== null;

/** The waiting requests, oldest first. */
export async function listRequests(db: D1Database): Promise<AccessRequest[]> {
  const { results } = await db.prepare(LIST).all<Row>();
  return results.map(toRequest);
}

/** One request by its id, or null. */
export async function getRequest(db: D1Database, id: string): Promise<AccessRequest | null> {
  const row = await db.prepare(GET).bind(id).first<Row>();
  return row ? toRequest(row) : null;
}

/** Deletes a request once decided; again changes nothing. */
export async function deleteRequest(db: D1Database, id: string): Promise<void> {
  await db.prepare(DELETE).bind(id).run();
}

/** Whether this normalised email already has a user, from a sign-in. */
export const isUser = async (db: D1Database, email: string) => (await db.prepare(IS_USER).bind(email).first()) !== null;

/** How many users there are: about the seats taken on the free plan. */
export const userCount = (db: D1Database) => count(db, USERS);
