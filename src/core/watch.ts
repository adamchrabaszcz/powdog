// The missed-run watch (#77, ADR 0012): when runs stop arriving, the owner hears it once, not every hour.
// Plain TypeScript, no I/O; the Worker's hourly cron reads the state and sends the message.

import { DEFAULT_SCORING } from './scoring/index.ts';
import { OUT_OF_DATE_HOURS } from './serve.ts';

export interface Alert {
  /** The run this outage started after: remembered, so the same outage isn't announced again. */
  runAt: string;
  /** Under ~40 characters, so it reads on a watch (ADR 0007). */
  title: string;
  message: string;
}

/**
 * An alert when the latest run is past the out-of-date mark and this outage hasn't been announced; null
 * otherwise. No run stored yet: nothing to watch, so nothing to say. Times are shown in `timeZone`
 * (stored UTC, shown Europe/Warsaw: AGENTS.md), the zone scoring uses.
 */
export function missedRun(latestRunAt: string | null, alertedFor: string | null, now: number, timeZone = DEFAULT_SCORING.daytime.timeZone): Alert | null {
  if (latestRunAt === null || alertedFor === latestRunAt) return null;
  const hours = Math.floor((now - Date.parse(latestRunAt)) / 3_600_000);
  if (now - Date.parse(latestRunAt) <= OUT_OF_DATE_HOURS * 3_600_000) return null;
  const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone }).format(new Date(latestRunAt));
  const place = timeZone.split('/').pop()!.replace(/_/g, ' ');
  return {
    runAt: latestRunAt,
    title: `powdog: no new run for ${hours} h`,
    message:
      `The last run was ${when} (${place} time); picks are now shown as out of date. ` +
      'Check the collect workflow in GitHub Actions: not started (the Worker’s GitHub token expired), failing, or the key changed. ' +
      'This is the only alert for this outage.',
  };
}
