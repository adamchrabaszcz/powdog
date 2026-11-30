// Users in D1 (#64, ADR 0009): a row per person who signed in through Access, with their home base.

import type { HomeBase } from '../core/drive.ts';

export interface User {
  id: string;
  email: string;
  home: HomeBase | null;
}

interface UserRow {
  id: string;
  email: string;
  home_lat: number | null;
  home_lon: number | null;
}

const FIND = 'SELECT id, email, home_lat, home_lon FROM users WHERE email = ?1';
// Two first requests at once both try to insert; the second finds the first's row.
const CREATE = 'INSERT INTO users (id, email, created_at) VALUES (?1, ?2, ?3) ON CONFLICT (email) DO NOTHING';
const SET_HOME = 'UPDATE users SET home_lat = ?2, home_lon = ?3 WHERE id = ?1';

const toUser = (r: UserRow): User => ({
  id: r.id,
  email: r.email,
  home: r.home_lat === null || r.home_lon === null ? null : { lat: r.home_lat, lon: r.home_lon },
});

/** The user with this email, created on their first signed-in request; Access decides who gets that far. */
export async function userFor(db: D1Database, email: string, now: number): Promise<User> {
  const found = await db.prepare(FIND).bind(email).first<UserRow>();
  if (found) return toUser(found);
  await db.prepare(CREATE).bind(crypto.randomUUID(), email, new Date(now).toISOString()).run();
  return toUser((await db.prepare(FIND).bind(email).first<UserRow>())!);
}

const FOR_TOKEN =
  'SELECT users.id, users.email, users.home_lat, users.home_lon FROM service_tokens JOIN users ON users.id = service_tokens.user_id WHERE service_tokens.client_id = ?1';

/** The user a service token acts for; null when it isn't linked to anyone: never a default user. */
export async function userForServiceToken(db: D1Database, clientId: string): Promise<User | null> {
  const row = await db.prepare(FOR_TOKEN).bind(clientId).first<UserRow>();
  return row ? toUser(row) : null;
}

/** Rounded to 2 decimals, about 1 km: close enough for a drive estimate, no closer (ADR 0009). */
export const roundHome = ({ lat, lon }: HomeBase): HomeBase => ({ lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 });

export async function setHome(db: D1Database, userId: string, home: HomeBase): Promise<HomeBase> {
  const rounded = roundHome(home);
  await db.prepare(SET_HOME).bind(userId, rounded.lat, rounded.lon).run();
  return rounded;
}
