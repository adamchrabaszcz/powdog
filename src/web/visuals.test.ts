import { describe, expect, it } from 'vitest';
import type { DayFacts, SnowFacts } from '../core/day-facts.ts';
import type { Score } from '../core/scoring/index.ts';
import { likelyCm } from './snow-screen.ts';
import { aspectRose, avalancheMark, bandLabel, chipRow, chipsFor, factChips, gauge, problemRow, readingNotes, reasonIcon, reasonIconOf } from './visuals.ts';

// The phone page's pictures (#174), each on its own.

const facts = (over: Partial<DayFacts> = {}): DayFacts => ({
  cloudPct: 40,
  sunFrom: 10,
  sunTo: 14,
  windKmh: 22,
  gustKmh: 35,
  tempMinC: -6,
  tempMaxC: -2,
  snowingCm: 0,
  rainMm: 0,
  snow: {},
  ...over,
});
const snow = (over: Partial<SnowFacts> = {}): SnowFacts => ({ freshCm: 12, quality: 'medium', surface: 'powder', crust: false, newSnowOnCrust: false, rainOnSnow: false, windPacked: false, ...over });
const said = (chips: { said: string }[]) => chips.map((c) => c.said);

describe('a day as icons (design round 4)', () => {
  it('reads the avalanche level, sky, wind, temperature, the side’s snow and the drive, in that order', () => {
    expect(said(factChips(2, facts(), snow(), 1.67))).toEqual([
      'avalanche danger 2',
      'some cloud, sunniest 10:00–14:00',
      'wind 22 km/h',
      '-6 to -2 °C',
      '12 cm fresh, medium',
      '1 h 40 min drive',
    ]);
  });

  it('shows the snow at the base as approximate, after the top’s snow and before the drive, only when the run has it (#231)', () => {
    const chips = factChips(2, facts({ base: { heightM: 690, depthCm: 3, snowFromM: 950 } }), snow(), 1.67);
    const base = chips.at(-2)!;
    expect(base.mark).toContain('ico-base');
    expect(base.value).toBe('~3');
    expect(base.said).toBe('about 3 cm at the base, 690 m, snow falls down to about 950 m');
    expect(factChips(2, facts({ base: { heightM: 690, depthCm: 0 } }), undefined, undefined).at(-1)!.said).toBe('about 0 cm at the base, 690 m');
    expect(factChips(2, facts(), snow(), 1.67).some((c) => c.mark.includes('ico-base'))).toBe(false);
  });

  it('says each number’s unit small after it: "cm" on snow, "km/h" on wind and gusts, "mm" on rain (#234)', () => {
    const units = (chips: { value: string; unit?: string }[]) => chips.filter((c) => c.value).map((c) => `${c.value}${c.unit ? ` ${c.unit}` : ''}`);
    expect(units(factChips(2, facts({ snowingCm: 4, base: { heightM: 690, depthCm: 3 } }), snow(), undefined))).toEqual(['4 cm', '22 km/h', '−6°', '12 cm', '~3 cm']);
    expect(units(factChips(2, facts(), snow({ newSnowOnCrust: true }), undefined)).at(-1)).toBe('12 cm');
    expect(units(factChips(2, facts({ rainMm: 2 }), undefined, undefined)).slice(0, 2)).toEqual(['2 mm', '22 km/h']);
    expect(units(factChips(2, facts({ gustKmh: 65 }), undefined, undefined))[1]).toBe('65 km/h');
    expect(chipRow(factChips(2, facts({ rainMm: 2 }), undefined, undefined))).toContain('<span class="num"><b>2</b><small>mm</small></span>');
  });

  it('draws the sun window in whole hours, each end to the nearest, and says it in full (#234, #238 review)', () => {
    const sun = (from: number, to: number) => factChips(2, facts({ cloudPct: 10, sunFrom: from, sunTo: to }), undefined, undefined)[1]!;
    expect([sun(10, 13).value, sun(10, 13).said]).toEqual(['10–13', 'sunny, sunniest 10:00–13:00']);
    expect(chipRow([sun(10, 13)])).toContain('<b>10–13</b>');
    const odd = sun(10.5, 13.75);
    expect([odd.value, odd.said]).toEqual(['11–14', 'sunny, sunniest 10:30–13:45']);
    // Never stretched: 10:20–12:20 stays two hours.
    expect(sun(10 + 1 / 3, 12 + 1 / 3).value).toBe('10–12');
    // Both ends meeting: one hour.
    expect(sun(10.75, 11.25).value).toBe('11');
  });

  it('shows the base as measured where a station anchors it: our depth run forward from the reading, no "~", a snow stake, the reading in the words (#234)', () => {
    const reading = { source: 'chmi', stationId: '0-203-0-11606', name: 'Harrachov', elevM: 675, depthCm: 14, at: '2026-12-09T06:00:00.000Z', role: 'anchor', anchored: true } as const;
    const f = facts({ base: { heightM: 690, depthCm: 11 } });
    // A later day, after new snow: 20 cm by our snowpack anchored on the reading and run forward, not the 14 cm read on Wednesday.
    const measured = factChips(2, facts({ base: { heightM: 690, depthCm: 20 } }), snow(), undefined, null, false, false, reading).at(-1)!;
    expect(measured.value).toBe('20');
    expect(measured.unit).toBe('cm');
    expect(measured.mark).toContain('ico-base');
    expect(measured.mark).toContain('ico-stake');
    expect(measured.said).toBe("20 cm at the base, run forward from Harrachov's 14 cm, 675 m, Wed 9 Dec (ČHMÚ)");
    // A check, or a reading far from our model, leaves the chip as it was.
    for (const other of [{ ...reading, role: 'check', anchored: false } as const, { ...reading, anchored: false, far: true } as const]) {
      const chip = factChips(2, f, snow(), undefined, null, false, false, other).at(-1)!;
      expect([chip.value, chip.said]).toEqual(['~11', 'about 11 cm at the base, 690 m']);
      expect(chip.mark).not.toContain('ico-stake');
    }
  });

  it('lists the readings an opened card shows: the top’s always, the base’s unless its chip shows it (#234)', () => {
    const n = { source: 'synop', stationId: '11735', name: 'Praděd', elevM: 1490, depthCm: 45, at: '2026-12-09T06:00:00.000Z', role: 'anchor', anchored: true } as const;
    const s = { spotId: 'praded' };
    expect(readingNotes(s, { stations: { praded: { top: n, base: n } } })).toEqual([n]);
    const far = { ...n, anchored: false, far: true } as const;
    expect(readingNotes(s, { stations: { praded: { base: far } } })).toEqual([far]);
    expect(readingNotes(s, { stations: {} })).toEqual([]);
    expect(readingNotes(s, {})).toEqual([]);
  });

  it('picks each icon from its number: sun, cloud, snowing, rain; calm, strong, gusts; cold, thaw', () => {
    const kinds = (f: DayFacts) => factChips(1, f, undefined, undefined).map((c) => c.mark.match(/ico-(\w+)/)?.[1] ?? 'ava');
    expect(kinds(facts({ cloudPct: 10, windKmh: 8, tempMinC: -14 }))).toEqual(['ava', 'sun', 'calm', 'cold']);
    expect(kinds(facts({ cloudPct: 90, windKmh: 45, tempMaxC: 3 }))).toEqual(['ava', 'cloudy', 'strong', 'thaw']);
    expect(kinds(facts({ snowingCm: 6, gustKmh: 65 }))).toEqual(['ava', 'snowing', 'gust', 'temp']);
    expect(kinds(facts({ rainMm: 2 }))).toEqual(['ava', 'rain', 'breeze', 'temp']);
  });

  it('shows a loaded crust before any fresh snow: an avalanche warning sign, never hidden (#177 review)', () => {
    expect(factChips(2, facts(), snow({ newSnowOnCrust: true }), undefined).at(-1)!.said).toBe('12 cm of new snow on a crust: poor bonding');
    expect(factChips(2, facts(), snow({ freshCm: 0, crust: true }), undefined).at(-1)!.said).toBe('a crust on top');
    expect(factChips(2, facts(), snow({ freshCm: 8, quality: 'light' }), undefined).at(-1)!.mark).toContain('ico-light');
  });

  it('takes the snow of the side the score is for, and leaves out what the run doesn’t have', () => {
    const s = { spotId: 'praded', date: '2026-11-30', avalancheLevel: 3, side: 'S', reasons: [] as string[] } as Score;
    const v = { facts: { praded: { '2026-11-30': facts({ snow: { N: snow({ freshCm: 30 }), S: snow({ freshCm: 4 }) } }) } }, driveHours: {} };
    expect(said(chipsFor(s, v)).at(-1)).toBe('4 cm fresh, medium');
    // A run before #176: only the avalanche chip; the reasons carry the rest.
    expect(said(chipsFor(s, { facts: {} }))).toEqual(['avalanche danger 3']);
  });

  it('says a level isn’t out yet only when the score’s own avalanche line does (#206 review)', () => {
    const at = (reasons: string[]) => said(chipsFor({ spotId: 'praded', date: '2026-12-01', avalancheLevel: 'unknown', reasons } as Score, { facts: {} }))[0];
    expect(at(['avalanche level not out yet: check the bulletin before going', 'base 40 cm'])).toBe('avalanche level not out yet');
    // After the failed rules when excluded.
    expect(at(['9 cm of snow: too thin to ride on grassy ground', 'avalanche level not out yet: check the bulletin before going'])).toBe('avalanche level not out yet');
    expect(at(['avalanche level not available: check the bulletin before going', 'bulletin not loaded: scored lower'])).toBe('avalanche level not available');
  });

  it('says a level isn’t given yet only when the score’s own avalanche line does (#222)', () => {
    const at = (reasons: string[]) => said(chipsFor({ spotId: 'szrenica', date: '2026-12-06', avalancheLevel: 'unknown', reasons } as Score, { facts: {} }))[0];
    expect(at(['avalanche bulletin out, no level yet: read its text before going', 'base 40 cm'])).toBe('avalanche level not given yet');
    expect(at(['9 cm of snow: too thin to ride on grassy ground', 'avalanche bulletin out, no level yet: read its text before going'])).toBe('avalanche level not given yet');
    expect(at(['avalanche level not out yet: check the bulletin before going'])).toBe('avalanche level not out yet');
    expect(at(['avalanche level not available: check the bulletin before going'])).toBe('avalanche level not available');
  });

  it('never draws an out-of-date run’s avalanche level as today’s: grey, unfilled, "not current" (#175 review)', () => {
    const [chip] = factChips(3, facts(), snow(), undefined, 'not current');
    expect(chip!.mark).not.toContain('var(--av3)');
    expect(chip!.mark).toContain('fill="none" stroke="var(--muted)"');
    expect(chip!.said).toBe('avalanche danger 3, not current');
    // The level is in the triangle only, never twice.
    expect(factChips(3, facts(), snow(), undefined)[0]!.value).toBe('');
  });

  it('rounds before it writes: a drive of 1.995 h is 2:00, −0.3 °C is 0° (#175 review)', () => {
    const values = (f: DayFacts, drive: number) => factChips(1, f, undefined, drive).map((c) => c.value);
    expect(values(facts({ tempMinC: -0.3 }), 1.995)).toContain('2:00');
    expect(values(facts({ tempMinC: -0.3 }), 1.995)).toContain('0°');
    expect(values(facts({ tempMinC: -6.6 }), 0.5)).toEqual(['', '10–14', '22', '−7°', '0:30']);
  });

  it('draws the avalanche level in its colour, "?" when unknown, "–" without a bulletin', () => {
    expect(avalancheMark(3)).toContain('fill="var(--av3)"');
    expect(avalancheMark('unknown')).toContain('>?</text>');
    expect(avalancheMark(null)).toContain('>–</text>');
  });
});

describe('reason icons', () => {
  it('gives every safety note the avalanche icon, whatever its words (#175 review)', () => {
    const s = { reasons: ['considerable danger: choose low-angle terrain', 'sunny'], failedRules: 0, notes: 1 } as Score;
    expect([reasonIconOf(s, 0), reasonIconOf(s, 1)]).toEqual(['avalanche', 'sun']);
    expect(reasonIcon('considerable danger: choose low-angle terrain')).toBe('avalanche');
  });

  it('finds the weather, the wind, the cold, the snow and the drive in the other reasons', () => {
    expect(reasonIcon('sunny from 10:00')).toBe('sun');
    expect(reasonIcon('too windy')).toBe('breeze');
    expect(reasonIcon('−4 °C: firm, not icy')).toBe('temp');
    expect(reasonIcon('a crust under the new snow')).toBe('crust'); // as the icon row draws it (#175 review)
    expect(reasonIcon('a little fresh snow: 3 cm')).toBe('fresh');
    expect(reasonIcon('about 2 h drive: a long day trip')).toBe('car');
    expect(reasonIcon('a weekday')).toBe('dot');
  });
});

describe('the gauge', () => {
  it('is green from the worth-going score, tan below, and named for screen readers', () => {
    expect(gauge(70, 48)).toContain('stroke="var(--high)" stroke-width="8"');
    expect(gauge(69, 48)).toContain('stroke="var(--accent)"');
    expect(gauge(69, 48)).toContain('role="img" aria-label="score 69 of 100"');
    expect(gauge(0, 48).match(/<circle/g)).toHaveLength(1);
  });

  it('is never green on an out-of-date run (#175 review)', () => {
    expect(gauge(90, 48, true)).not.toContain('var(--high)');
    expect(gauge(90, 48, true)).toContain('aria-label="score 90 of 100, not current"');
  });
});

describe('snow bars', () => {
  it('stand for the middle of the low and high figures, or the one figure there is', () => {
    expect(likelyCm({ lo: 19, hi: 45 })).toBe(32);
    expect(likelyCm({ lo: null, hi: null, cm: 23.6 })).toBe(24);
  });
});

describe('a near miss’s gauge (#175 feedback: one picture for every score)', () => {
  it('is pale, filled to the score it would have had, named as such, never green', () => {
    const g = gauge(74, 40, false, true);
    expect(g).toContain('aria-label="would score 74"');
    expect(g).toContain('stroke="var(--muted)" stroke-width="8"');
    expect(g).toContain('opacity=".45"');
    expect(g).not.toContain('stroke="var(--high)" stroke-width="8"');
  });
});

describe('the bulletin’s avalanche problems (#186)', () => {
  const s = { spotId: 'stubai', date: '2026-12-06', avalancheLevel: 2 } as Score;
  const slab = { type: 'wind_slab' as const, aspects: ['N' as const, 'NE' as const], lower: 2000, upper: 2800 };
  const at = (problems: unknown[], expired = false) => ({ avalanche: { stubai: { '2026-12-06': { until: '2026-12-06T16:00:00Z', expired, problems } } } }) as never;

  it('fills the compass’s wedges of the problem’s slopes, north at the top', () => {
    const fills = [...aspectRose(['N', 'E']).matchAll(/fill="([^"]+)"/g)].map((m) => m[1]);
    expect(fills).toEqual(['currentColor', 'var(--track)', 'currentColor', 'var(--track)', 'var(--track)', 'var(--track)', 'var(--track)', 'var(--track)']);
    // North's wedge spans the top: from the left of 12 o'clock to its right.
    expect(aspectRose(['N'])).toContain('<path d="M12 12L8.2 2.8A10 10 0 0 1 15.8 2.8Z"');
  });

  it('puts the heights short, and nothing for every height', () => {
    expect(bandLabel({ lower: 2000, upper: 2800 })).toBe('2000–2800 m');
    expect(bandLabel({ lower: 2400, upper: null })).toBe('2400 m+');
    expect(bandLabel({ lower: null, upper: 1800 })).toBe('below 1800 m');
    expect(bandLabel({ lower: 'treeline', upper: null })).toBe('treeline+');
    expect(bandLabel({ lower: null, upper: 'treeline' })).toBe('below treeline');
    expect(bandLabel({ lower: 1500, upper: 'treeline' })).toBe('1500 m–treeline');
    expect(bandLabel({ lower: null, upper: null })).toBe('');
  });

  it('draws each problem as its icon, compass and heights, said in words, with the bulletin’s day', () => {
    const row = problemRow(s, at([slab, { type: 'wet_snow', aspects: [], lower: null, upper: null }]));
    expect(row).toContain('aria-label="Wind slab, on north, north-east slopes, 2000–2800 m"><span class="pics"><svg class="ico ico-p-wind_slab"');
    expect(row).toContain('<span class="pname">Wind slab</span><b>2000–2800 m</b>');
    expect(row).toContain('aria-label="Wet snow, slopes not given, at every height"');
    expect(row).toContain('<span class="muted when">bulletin for Sun 6 Dec</span>');
  });

  it('marks the day of a bulletin that has ended, as the level is', () => {
    expect(problemRow(s, at([slab], true))).toContain('<span class="muted when">bulletin for Sun 6 Dec, expired</span>');
  });

  it('marks it ended whatever the level: an unrated bulletin’s problems end with it too (#190 review)', () => {
    expect(problemRow({ ...s, avalancheLevel: 'unknown' }, at([slab], true))).toContain('<span class="muted when">bulletin for Sun 6 Dec, expired</span>');
  });

  it('draws nothing without problems: none that reach the spot, no bulletin, or a run before it', () => {
    expect(problemRow(s, at([]))).toBe('');
    expect(problemRow(s, { avalanche: {} })).toBe('');
    expect(problemRow(s, {})).toBe('');
  });
});
