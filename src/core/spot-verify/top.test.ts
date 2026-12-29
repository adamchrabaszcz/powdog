import { describe, expect, it } from 'vitest';
import { ELEVATION_SOURCE } from './elevation.ts';
import { DEFAULT_SPOT_VERIFY } from './settings.ts';
import { verifyTop } from './top.ts';

const s = DEFAULT_SPOT_VERIFY;

describe('verifyTop (#412)', () => {
  it('sources the height at the point when the riding is no more than the margin higher', () => {
    expect(verifyTop(1774.4, { what: 'lifts', m: 1850 }, s)).toEqual({
      field: 'topElevationM',
      sourced: true,
      value: 1774,
      source: ELEVATION_SOURCE,
      note: "the height at the point; LiftRadar's lifts reach 1850 m",
    });
    const ground = verifyTop(1300, { what: 'ground', m: 1400 }, s);
    expect(ground).toMatchObject({ sourced: true, value: 1300, note: 'the height at the point; nothing within 1000 m is more than 100 m higher' });
    expect(ground.sourced && ground.confirm).toBeUndefined();
  });

  it('asks to confirm when a lift reaches more than the margin above the point', () => {
    const f = verifyTop(1774, { what: 'lifts', m: 2411 }, s);
    expect(f).toMatchObject({ sourced: true, confirm: true, value: 1774, source: ELEVATION_SOURCE });
    expect(f.sourced && f.note).toBe("the height at the point; LiftRadar's lifts reach 2411 m, 637 m above the point: move the point to the top?");
  });

  it('asks to confirm when the ground reaches more than the margin above the point', () => {
    const f = verifyTop(1410, { what: 'ground', m: 1620 }, s);
    expect(f).toMatchObject({ sourced: true, confirm: true, value: 1410 });
    expect(f.sourced && f.note).toBe('the height at the point; the ground within 1000 m reaches 1620 m, 210 m above the point: is the point the top?');
  });

  it('takes exactly the margin as no warning', () => {
    expect(verifyTop(1300, { what: 'ground', m: 1400 }, s)).not.toHaveProperty('confirm');
    expect(verifyTop(1300, { what: 'ground', m: 1401 }, s)).toHaveProperty('confirm', true);
  });

  it('asks to confirm a lift spot with no lift tops to compare with', () => {
    const f = verifyTop(1774, 'no-lift-tops', s);
    expect(f).toMatchObject({ sourced: true, confirm: true, value: 1774 });
    expect(f.sourced && f.note).toBe('the height at the point; no LiftRadar lift tops to compare with');
  });

  it('leaves the field to verify with the reason when there is no height at the point', () => {
    expect(verifyTop(null, { what: 'ground', m: 1400 }, s)).toEqual({ field: 'topElevationM', sourced: false, reason: "Open-Meteo's elevation API gave no height at the point" });
    expect(verifyTop(null, 'no-lift-tops', s, "Open-Meteo's elevation API timed out")).toMatchObject({ sourced: false, reason: "Open-Meteo's elevation API timed out" });
  });
});
