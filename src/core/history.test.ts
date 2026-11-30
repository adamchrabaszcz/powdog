import { describe, expect, it } from 'vitest';
import { HISTORY_VARIABLES, historyRow } from './history.ts';
import type { SpotSeries } from './open-meteo.ts';

// The lean row per spot and run (ADR 0005, #76): the forecast hours only, the five variables, every model.

const times = ['2026-11-29T22:00Z', '2026-11-29T23:00Z', '2026-11-30T00:00Z', '2026-11-30T01:00Z'];
const series: SpotSeries = {
  id: 'praded',
  times,
  values: {
    icon_d2: { temperature_2m: [-1, -2, -3.456, null], snowfall_water_equivalent: [0, 0, 0.123, 0.5], rain: [0, 0, 0, 0] },
    ecmwf_ifs025: { temperature_2m: [-1, -2, -3, -4] },
  },
};

describe('historyRow', () => {
  it('keeps the hours from the forecast start (Open-Meteo writes them without seconds), every model, rounded', () => {
    expect(historyRow(series, '2026-11-30T00:00:00Z')).toEqual({
      v: 1,
      from: '2026-11-30T00:00Z',
      hours: 2,
      values: {
        icon_d2: { snowfall_water_equivalent: [0.12, 0.5], temperature_2m: [-3.46, null] },
        ecmwf_ifs025: { temperature_2m: [-3, -4] },
      },
    });
  });

  it('leaves out what checking forecasts doesn’t need', () => {
    const row = historyRow(series, '2026-11-30T00:00:00Z');
    expect(Object.keys(row.values.icon_d2!)).not.toContain('rain');
    for (const v of Object.keys(row.values.icon_d2!)) expect(HISTORY_VARIABLES).toContain(v);
  });

  it('is empty, not wrong, when no hour is at or after the start', () => {
    expect(historyRow(series, '2026-12-01T00:00:00Z')).toMatchObject({ hours: 0, values: { icon_d2: { temperature_2m: [] } } });
  });
});
