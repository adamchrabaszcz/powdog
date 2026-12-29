import { describe, expect, it } from 'vitest';
import { ELEVATION_SOURCE } from './elevation.ts';
import { liftReach } from './lifts.ts';
import { DEFAULT_SPOT_VERIFY } from './settings.ts';
import { groundReach, topToCompare, verifyTop } from './top.ts';

const s = DEFAULT_SPOT_VERIFY;
const note = (f: ReturnType<typeof verifyTop>) => (f.sourced ? f.note : f.reason);

describe('verifyTop (#412)', () => {
  it('sources the height at the point when the riding is no more than the margin higher', () => {
    expect(verifyTop(1774.4, { what: 'lifts', m: 1850 }, s, 1774)).toEqual({
      field: 'topElevationM',
      sourced: true,
      value: 1774,
      source: ELEVATION_SOURCE,
      note: "the height at the point; LiftRadar's lifts reach 1850 m",
    });
    const ground = verifyTop(1300, { what: 'ground', m: 1400 }, s, 1300);
    expect(ground).toMatchObject({ sourced: true, value: 1300, note: 'the height at the point; nothing within 1000 m is more than 100 m higher' });
    expect(ground.sourced && ground.confirm).toBeUndefined();
  });

  it('asks to confirm when a lift reaches more than the margin above the point', () => {
    const f = verifyTop(1774, { what: 'lifts', m: 2411 }, s, 1774);
    expect(f).toMatchObject({ sourced: true, confirm: true, value: 1774, source: ELEVATION_SOURCE });
    expect(note(f)).toBe("the height at the point; LiftRadar's lifts reach 2411 m, 637 m above the point: move the point to the top?");
  });

  it('asks to confirm when the ground reaches more than the margin above the point', () => {
    const f = verifyTop(1410, { what: 'ground', m: 1620 }, s, 1410);
    expect(f).toMatchObject({ sourced: true, confirm: true, value: 1410 });
    expect(note(f)).toBe('the height at the point; the ground within 1000 m reaches 1620 m, 210 m above the point: is the point the top?');
  });

  it('names the model’s own top when a warning or a missing comparison sets another, not when they are equal', () => {
    expect(note(verifyTop(1774, { what: 'lifts', m: 2411 }, s, 2313))).toMatch(/move the point to the top\?; the model proposed 2313 m$/);
    expect(note(verifyTop(1774, { what: 'lifts', m: 2411 }, s, 1774))).not.toContain('the model proposed');
    expect(note(verifyTop(1774, { what: 'lifts', m: null }, s, 2313))).toMatch(/; the model proposed 2313 m$/);
    expect(note(verifyTop(1774.4, { what: 'lifts', m: null }, s, 1774))).not.toContain('the model proposed');
    // a sourced top names the model's number too, when it differs: both show in the table
    expect(note(verifyTop(1700, { what: 'ground', m: 1750 }, s, 2000))).toMatch(/more than 100 m higher; the model proposed 2000 m$/);
    expect(note(verifyTop(1700, { what: 'ground', m: 1750 }, s, 1700))).not.toContain('the model proposed');
  });

  it('takes exactly the margin as no warning', () => {
    expect(verifyTop(1300, { what: 'ground', m: 1400 }, s, 1300)).not.toHaveProperty('confirm');
    expect(verifyTop(1300, { what: 'ground', m: 1401 }, s, 1300)).toHaveProperty('confirm', true);
  });

  it('asks to confirm a lift spot with no lift tops to compare with, saying why when its file failed', () => {
    expect(note(verifyTop(1774, { what: 'lifts', m: null }, s, 1774))).toBe('the height at the point; no LiftRadar lift tops to compare with');
    const f = verifyTop(1774, liftReach({ kind: 'failed', reason: 'timed out' }), s, 1774);
    expect(f).toMatchObject({ sourced: true, confirm: true, value: 1774 });
    expect(note(f)).toBe("the height at the point; no LiftRadar lift tops to compare with (LiftRadar's details file could not be read (timed out))");
    expect(note(verifyTop(1774, liftReach({ kind: 'missing' }), s, 1774))).toContain("(LiftRadar's details file is not there)");
    expect(note(verifyTop(1774, liftReach({ kind: 'json', json: { lifts: [] } }), s, 1774))).toBe('the height at the point; no LiftRadar lift tops to compare with');
  });

  it('asks to confirm a touring spot whose grid gave only the point’s height, never claiming nothing is higher', () => {
    const f = verifyTop(1300, groundReach([1300, null, null, null]), s, 1300);
    expect(f).toMatchObject({ sourced: true, confirm: true, value: 1300 });
    expect(note(f)).toBe('the height at the point; no heights around it to compare with');
    expect(groundReach([1300])).toEqual({ what: 'ground', m: null });
    expect(groundReach([null, null])).toEqual({ what: 'ground', m: null });
    expect(groundReach([1300, 1250, null, 1620])).toEqual({ what: 'ground', m: 1620 });
  });

  it('leaves the field to verify with the reason when there is no height at the point', () => {
    expect(verifyTop(null, { what: 'ground', m: 1400 }, s, 1300)).toEqual({ field: 'topElevationM', sourced: false, reason: "Open-Meteo's elevation API gave no height at the point" });
    expect(verifyTop(null, { what: 'lifts', m: null }, s, 1300, "Open-Meteo's elevation API timed out")).toMatchObject({ sourced: false, reason: "Open-Meteo's elevation API timed out" });
  });
});

describe('topToCompare (#412)', () => {
  it('is the point’s rounded height, the model’s own top without one', () => {
    expect(topToCompare(1249.6, 1300)).toBe(1250);
    expect(topToCompare(null, 1300)).toBe(1300);
  });
});
