// Pick alerts after a stored run (#83, ADR 0012): for each user with a topic, their view of the run, the
// new alerts (rule in core), sent through ntfy, and what was sent remembered in KV per user.

import catalogue from '../../config/spots.json' with { type: 'json' };
import { pickAlerts } from '../core/alerts.ts';
import { avalancheAlerts } from '../core/avalanche-alerts.ts';
import { type SentSnow, snowAlerts } from '../core/snow-alerts.ts';
import { localDate } from '../core/labels.ts';
import { type SentWindow, planAheadAlerts } from '../core/plan-ahead.ts';
import { DEFAULT_SCORING } from '../core/scoring/index.ts';
import { TOP_PICKS, latestView } from '../core/serve.ts';
import type { Catalogue } from '../core/spots.ts';
import type { LatestRun } from '../core/store.ts';
import { notify } from './notify.ts';
import { usersWithTopic } from './users.ts';

const { spots } = catalogue as Catalogue;
const rangeOf = Object.fromEntries(spots.map((s) => [s.id, s.range]));

/** KV key with the alerts already sent to a user: `{ "mode:date:spot": "date" }`. */
export const sentKey = (userId: string) => `pick-alerts:${userId}`;
/** KV key with the snowfall heads-ups already sent to a user, per range (#84). */
export const snowSentKey = (userId: string) => `snow-alerts:${userId}`;

/**
 * Sends each user their new pick alerts from this run. One user's failure (ntfy down, a bad topic) is
 * logged and doesn't stop the others; what wasn't sent isn't remembered, so the next run tries again.
 */
export async function sendPickAlerts(db: D1Database, kv: KVNamespace, run: LatestRun, now: number, fetchFn: typeof fetch = fetch): Promise<number> {
  let sent = 0;
  for (const user of await usersWithTopic(db)) {
    try {
      const before = (await kv.get<Record<string, string>>(sentKey(user.id), 'json')) ?? {};
      const view = latestView(run, { now, home: user.home, spots, top: TOP_PICKS });
      const alerts = pickAlerts(view, new Set(Object.keys(before)), now);
      if (alerts.length === 0) continue;
      // Days that have passed are forgotten, so the record stays small.
      const today = localDate(now, DEFAULT_SCORING.daytime.timeZone);
      const after = Object.fromEntries(Object.entries(before).filter(([, date]) => date >= today));
      try {
        for (const a of alerts) {
          await notify(fetchFn, user.topic, { title: a.title, message: a.message, priority: DEFAULT_SCORING.alerts.priority });
          after[a.key] = a.date;
          sent++;
        }
      } finally {
        // What did go out is remembered even when a later message fails: never the same alert twice.
        await kv.put(sentKey(user.id), JSON.stringify(after));
      }
    } catch (e) {
      // Never the topic or the email: both are personal.
      console.warn(`pick alerts for user ${user.id} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return sent;
}

/** KV key with the avalanche levels already told to a user, per spot (#187): `{ spot: level }`. */
export const avalancheSentKey = (userId: string) => `avalanche-alerts:${userId}`;

/**
 * Sends each user their new avalanche alerts (#187): a watched spot's level rising to the bar, once per
 * rise, remembered per user. Failures as for pick alerts: logged, the others go on, and what wasn't sent
 * is tried again next run. KV is written only when what's remembered changes.
 */
export async function sendAvalancheAlerts(db: D1Database, kv: KVNamespace, run: LatestRun, now: number, fetchFn: typeof fetch = fetch): Promise<number> {
  let sent = 0;
  for (const user of await usersWithTopic(db)) {
    try {
      const before = (await kv.get<Record<string, number>>(avalancheSentKey(user.id), 'json')) ?? {};
      const view = latestView(run, { now, home: user.home, spots, top: TOP_PICKS });
      const { alerts, remember: after } = avalancheAlerts(view, before, now);
      if (alerts.length === 0 && JSON.stringify(after) === JSON.stringify(before)) continue;
      try {
        for (const a of alerts) {
          await notify(fetchFn, user.topic, { title: a.title, message: a.message, priority: DEFAULT_SCORING.alerts.priority });
          after[a.spotId] = a.level;
          sent++;
        }
      } finally {
        await kv.put(avalancheSentKey(user.id), JSON.stringify(after));
      }
    } catch (e) {
      console.warn(`avalanche alerts for user ${user.id} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return sent;
}

/** KV key with the plan-ahead heads-ups already sent to a user, per range (#146). */
export const planAheadSentKey = (userId: string) => `plan-ahead-alerts:${userId}`;

/**
 * Sends each user their new plan-ahead heads-ups (#146): only from the run that read the ensemble, per
 * range, remembered per user so a snowfall is told once (plus one "very likely"). Failures as for the
 * snowfall heads-up. Nothing personal goes into the rule: everyone with a topic gets the same windows.
 */
export async function sendPlanAheadAlerts(db: D1Database, kv: KVNamespace, run: LatestRun, now: number, fetchFn: typeof fetch = fetch): Promise<number> {
  if (!run.planAhead || run.planAhead.at !== run.runAt) return 0;
  let sent = 0;
  for (const user of await usersWithTopic(db)) {
    try {
      const before = (await kv.get<Record<string, SentWindow>>(planAheadSentKey(user.id), 'json')) ?? {};
      const { alerts, remember: after } = planAheadAlerts(run.planAhead, run.runAt, run.spotNames, before, now);
      if (alerts.length === 0 && JSON.stringify(after) === JSON.stringify(before)) continue;
      try {
        for (const a of alerts) {
          await notify(fetchFn, user.topic, { title: a.title, message: a.message, priority: DEFAULT_SCORING.planAhead.alert.priority });
          after[a.range] = a.sent;
          sent++;
        }
      } finally {
        await kv.put(planAheadSentKey(user.id), JSON.stringify(after));
      }
    } catch (e) {
      console.warn(`plan-ahead alerts for user ${user.id} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return sent;
}

/**
 * Sends each user their new snowfall heads-ups from this run (#84), per range, remembered per user so a
 * snowfall is told once (plus one update). Failures as for pick alerts: logged, the others go on, and
 * what wasn't sent is tried again next run. A run without a snowfall summary sends nothing.
 */
export async function sendSnowAlerts(db: D1Database, kv: KVNamespace, run: LatestRun, now: number, fetchFn: typeof fetch = fetch): Promise<number> {
  if (!run.snow) return 0;
  let sent = 0;
  for (const user of await usersWithTopic(db)) {
    try {
      const before = (await kv.get<Record<string, SentSnow>>(snowSentKey(user.id), 'json')) ?? {};
      const view = latestView(run, { now, home: user.home, spots, top: TOP_PICKS });
      const { alerts, remember: after } = snowAlerts(run.snow, rangeOf, view, before, now);
      // A storm going on moves the end remembered, so it's saved even with nothing to send.
      if (alerts.length === 0 && JSON.stringify(after) === JSON.stringify(before)) continue;
      try {
        for (const a of alerts) {
          await notify(fetchFn, user.topic, { title: a.title, message: a.message, priority: DEFAULT_SCORING.alerts.priority });
          after[a.range] = a.sent;
          sent++;
        }
      } finally {
        await kv.put(snowSentKey(user.id), JSON.stringify(after));
      }
    } catch (e) {
      console.warn(`snowfall alerts for user ${user.id} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return sent;
}
