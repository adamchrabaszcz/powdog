// When the collector runs (ADR 0013): the Worker's hourly cron asks GitHub to start it at these hours,
// the times Open-Meteo's runs are fresh (ADR 0003). Plain TypeScript, no I/O.

/** UTC hours at which a collector run starts. */
export const COLLECT_HOURS_UTC: readonly number[] = [4, 10, 16, 22];

/** True when the hour `now` falls in is a collect hour: the hourly cron fires once in it, so one run. */
export function collectDue(now: number, hours: readonly number[] = COLLECT_HOURS_UTC): boolean {
  return hours.includes(new Date(now).getUTCHours());
}
