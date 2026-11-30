// The hourly missed-run watch (#77, ADR 0012): reads the latest run's time, and when it's past the
// out-of-date mark, tells the owner once per outage through ntfy. A KV write only when it alerts.

import type { LatestRun } from '../core/store.ts';
import { missedRun } from '../core/watch.ts';
import { notify } from './notify.ts';
import { LATEST_KEY } from './store.ts';

/** The run the last alert was about; a new outage starts after a newer run. */
export const ALERTED_KEY = 'missed-run-alerted';

export type WatchResult = 'quiet' | 'alerted' | 'no-topic';

export async function watchRuns(kv: KVNamespace, topic: string | undefined, now: number, fetchFn: typeof fetch = fetch): Promise<WatchResult> {
  const [latest, alertedFor] = await Promise.all([kv.get<LatestRun>(LATEST_KEY, 'json'), kv.get(ALERTED_KEY)]);
  const alert = missedRun(latest?.runAt ?? null, alertedFor, now);
  if (!alert) return 'quiet';
  if (!topic) {
    // Not remembered as sent: once the topic is set, the next hour alerts.
    console.warn(`missed run since ${alert.runAt}, but NTFY_TOPIC isn't set`);
    return 'no-topic';
  }
  await notify(fetchFn, topic, { title: alert.title, message: alert.message, priority: 4 });
  await kv.put(ALERTED_KEY, alert.runAt);
  return 'alerted';
}
