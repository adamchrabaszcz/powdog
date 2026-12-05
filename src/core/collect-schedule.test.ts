import { describe, expect, it } from 'vitest';
import { COLLECT_HOURS_UTC, ENSEMBLE_HOUR_UTC, collectDue, ensembleDue } from './collect-schedule.ts';

// The hourly cron starts the collector 4 times a day, and only then (#87, ADR 0013).

const at = (iso: string) => Date.parse(iso);

describe('collectDue', () => {
  it('is due at the cron minute of each collect hour, in UTC', () => {
    for (const h of ['04', '10', '16', '22']) expect(collectDue(at(`2026-12-01T${h}:07:00Z`))).toBe(true);
  });

  it('is not due in any other hour of the day', () => {
    const due = Array.from({ length: 24 }, (_, h) => collectDue(at(`2026-12-01T${String(h).padStart(2, '0')}:07:00Z`)));
    expect(due.filter(Boolean)).toHaveLength(4);
  });

  it('goes by UTC, not Warsaw time: 05:07 in Warsaw in winter is 04:07 UTC', () => {
    expect(collectDue(at('2026-12-01T05:07:00+01:00'))).toBe(true);
    expect(collectDue(at('2026-12-01T04:07:00+01:00'))).toBe(false);
  });

  it('takes other hours when given them', () => {
    expect(collectDue(at('2026-12-01T06:07:00Z'), [6])).toBe(true);
    expect(collectDue(at('2026-12-01T04:07:00Z'), [6])).toBe(false);
  });
});

describe('ensembleDue (#144)', () => {
  it('reads the ensemble at one collect run a day: 10 UTC, after ECMWF’s overnight run', () => {
    const due = COLLECT_HOURS_UTC.filter((h) => ensembleDue(at(`2026-12-01T${String(h).padStart(2, '0')}:07:00Z`)));
    expect(due).toEqual([ENSEMBLE_HOUR_UTC]);
    expect(ENSEMBLE_HOUR_UTC).toBe(10);
  });
});
