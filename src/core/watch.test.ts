import { describe, expect, it } from 'vitest';
import { missedRun } from './watch.ts';

// When runs stop arriving, the owner hears it once per outage (#77, ADR 0012).

const RUN = '2026-11-30T04:17:00.000Z';
const after = (h: number) => Date.parse(RUN) + h * 3_600_000;

describe('missedRun', () => {
  it('says nothing while the latest run is 8 h old or less', () => {
    expect(missedRun(RUN, null, after(1))).toBeNull();
    expect(missedRun(RUN, null, after(8))).toBeNull();
  });

  it('alerts once the run is out of date, short enough to read on a watch, naming the run', () => {
    const alert = missedRun(RUN, null, after(8.1))!;
    expect(alert).toMatchObject({ runAt: RUN, title: 'powdog: no new run for 8 h' });
    expect(alert.title.length).toBeLessThanOrEqual(40);
    // Stored UTC, shown in Warsaw time: 04:17 UTC is 05:17 in winter.
    expect(alert.message).toMatch(/30 Nov, 05:17 \(Warsaw time\)/);
    expect(alert.message).toMatch(/GitHub Actions/);
    // The Worker starts the collector (#87): the likely cause is its token, not GitHub's 60-day pause.
    expect(alert.message).toMatch(/GitHub token expired/);
    expect(alert.message).not.toMatch(/60 quiet days/);
  });

  it('shows the time in the zone it is given, summer time included', () => {
    const summer = '2026-07-01T04:17:00.000Z';
    expect(missedRun(summer, null, Date.parse(summer) + 9 * 3_600_000)!.message).toMatch(/1 Jul, 06:17 \(Warsaw time\)/);
    expect(missedRun(RUN, null, after(9), 'America/New_York')!.message).toMatch(/29 Nov, 23:17 \(New York time\)/);
  });

  it('alerts once per outage, not every hour', () => {
    expect(missedRun(RUN, RUN, after(9))).toBeNull();
    expect(missedRun(RUN, RUN, after(30))).toBeNull();
  });

  it('alerts again for a new outage after a newer run', () => {
    const newer = '2026-11-30T10:17:00.000Z';
    expect(missedRun(newer, RUN, Date.parse(newer) + 9 * 3_600_000)).toMatchObject({ runAt: newer });
  });

  it('says nothing when no run has been stored yet', () => {
    expect(missedRun(null, null, after(100))).toBeNull();
  });
});
