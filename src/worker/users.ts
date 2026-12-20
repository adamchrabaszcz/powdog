// Users in D1 (#64, ADR 0009): a row per person who signed in through Access, with their home base.

import type { HomeBase } from '../core/drive.ts';
import { type Settings, settingsFrom } from '../core/settings.ts';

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

const WITH_TOPIC = 'SELECT id, email, home_lat, home_lon, ntfy_topic FROM users WHERE ntfy_topic IS NOT NULL';

/** Users who get alerts, each with their own private ntfy topic (#83, ADR 0007). */
export async function usersWithTopic(db: D1Database): Promise<(User & { topic: string })[]> {
  const { results } = await db.prepare(WITH_TOPIC).all<UserRow & { ntfy_topic: string }>();
  return results.map((r) => ({ ...toUser(r), topic: r.ntfy_topic }));
}

const TOPIC_OF = 'SELECT ntfy_topic FROM users WHERE id = ?1';
const SET_TOPIC = 'UPDATE users SET ntfy_topic = ?2 WHERE id = ?1';

/**
 * The user's confirmed ntfy topic, or null (#172). Kept apart from `User`, which goes into views: the topic
 * works like a password.
 */
export async function topicOf(db: D1Database, userId: string): Promise<string | null> {
  const row = await db.prepare(TOPIC_OF).bind(userId).first<{ ntfy_topic: string | null }>();
  return row?.ntfy_topic ?? null;
}

/** Sets the user's topic, so the alerts reach it; null turns them off (#172). */
export async function setTopic(db: D1Database, userId: string, topic: string | null): Promise<void> {
  await db.prepare(SET_TOPIC).bind(userId, topic).run();
}

const SETTINGS_OF = 'SELECT settings FROM users WHERE id = ?1';
const SET_SETTINGS = 'UPDATE users SET settings = ?2 WHERE id = ?1';

/**
 * The user's settings (#224, ADR 0015), checked in core: stored JSON that doesn't parse or no longer passes
 * reads as the defaults, never an error. Kept apart from `User`, like the topic; never logged.
 */
export async function settingsOf(db: D1Database, userId: string): Promise<Settings> {
  const row = await db.prepare(SETTINGS_OF).bind(userId).first<{ settings: string | null }>();
  if (!row?.settings) return {};
  try {
    return settingsFrom(JSON.parse(row.settings));
  } catch {
    return {};
  }
}

/** Stores the user's settings, only what they changed; none stores null, all defaults. */
export async function saveSettings(db: D1Database, userId: string, settings: Settings): Promise<void> {
  await db.prepare(SET_SETTINGS).bind(userId, Object.keys(settings).length ? JSON.stringify(settings) : null).run();
}

const FAVOURITES_OF = 'SELECT spot_id FROM favourites WHERE user_id = ?1 ORDER BY spot_id';
const ADD_FAVOURITE = 'INSERT INTO favourites (user_id, spot_id) VALUES (?1, ?2) ON CONFLICT DO NOTHING';
const REMOVE_FAVOURITE = 'DELETE FROM favourites WHERE user_id = ?1 AND spot_id = ?2';

/** The user's favourite spots' ids (#268), their own only; the caller keeps those in the catalogue. Never logged. */
export async function favouritesOf(db: D1Database, userId: string): Promise<string[]> {
  const { results } = await db.prepare(FAVOURITES_OF).bind(userId).all<{ spot_id: string }>();
  return results.map((r) => r.spot_id);
}

/** Adds a spot to the user's favourites or removes it (#268); either again changes nothing. */
export async function setFavourite(db: D1Database, userId: string, spotId: string, on: boolean): Promise<void> {
  await db.prepare(on ? ADD_FAVOURITE : REMOVE_FAVOURITE).bind(userId, spotId).run();
}

/** Rounded to 2 decimals, about 1 km: close enough for a drive estimate, no closer (ADR 0009). */
export const roundHome = ({ lat, lon }: HomeBase): HomeBase => ({ lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100 });

export async function setHome(db: D1Database, userId: string, home: HomeBase): Promise<HomeBase> {
  const rounded = roundHome(home);
  await db.prepare(SET_HOME).bind(userId, rounded.lat, rounded.lon).run();
  return rounded;
}
