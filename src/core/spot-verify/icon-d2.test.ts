import { describe, expect, it } from 'vitest';
import { iconD2Coverage, iconD2Url } from './icon-d2.ts';

const p = { lat: 49.5, lon: 19.3 };

describe('ICON-D2 at a new spot (#273)', () => {
  it('asks one day of one small variable from ICON-D2 alone', () => {
    expect(iconD2Url(p)).toBe('https://api.open-meteo.com/v1/forecast?latitude=49.5&longitude=19.3&models=icon_d2&hourly=temperature_2m&forecast_days=1');
  });

  it('covers the spot with any value, not with nulls only', () => {
    expect(iconD2Coverage({ kind: 'json', json: { hourly: { temperature_2m: [null, -3.1] } } }, p).covered).toBe(true);
    expect(iconD2Coverage({ kind: 'json', json: { hourly: { temperature_2m: [null, null] } } }, p).covered).toBe(false);
  });

  it('is outside where Open-Meteo says it has no data there (HTTP 400, 23 Dec 2026)', () => {
    const noData = { reason: 'No data is available for this location', error: true };
    expect(iconD2Coverage({ kind: 'failed', reason: 'HTTP 400', json: noData }, p).covered).toBe(false);
  });

  it('leaves it unknown when the call fails otherwise, or the answer has no hours', () => {
    expect(iconD2Coverage({ kind: 'failed', reason: 'HTTP 502' }, p)).toMatchObject({ covered: null, note: 'HTTP 502' });
    expect(iconD2Coverage({ kind: 'failed', reason: 'HTTP 400', json: { reason: 'Parameter x is invalid', error: true } }, p).covered).toBeNull();
    expect(iconD2Coverage({ kind: 'json', json: { error: true } }, p).covered).toBeNull();
  });
});
