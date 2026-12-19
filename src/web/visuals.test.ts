import { describe, expect, it } from 'vitest';
import type { DayFacts, SnowFacts } from '../core/day-facts.ts';
import type { LiftStatus } from '../core/lift-status.ts';
import type { Score } from '../core/scoring/index.ts';
import { likelyCm } from './snow-screen.ts';
import {
  type Chip,
  type Icon,
  type Line,
  aspectRose,
  avalancheMark,
  bandLabel,
  bottomLine,
  chipRow,
  chipsFor,
  factChips,
  gauge,
  groupedLines,
  icon,
  liftBlock,
  problemRow,
  readingNotes,
  reasonIcon,
  reasonIconOf,
  reasonOrder,
} from './visuals.ts';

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
  it('reads the avalanche level, sky, the side’s fresh snow, wind, temperature, the snowpack mark and the drive, in that order (#241)', () => {
    expect(said(factChips(2, facts(), snow({ depthCm: 40, depthState: 'enough' }), 1.67))).toEqual([
      'avalanche danger 2',
      'some cloud, sunniest 10:00–14:00',
      '12 cm fresh, medium',
      'wind 22 km/h',
      '-6 to -2 °C',
      'enough snow: about 40 cm at the top',
      '1 h 40 min drive',
    ]);
  });

  it('shows the snowpack mark as the ground rule judges it, the top’s depth under it, never the bottom’s (#241)', () => {
    const mark = (depthState: 'enough' | 'thin' | 'out', depthCm: number) => factChips(2, facts(), snow({ depthCm, depthState }), undefined).at(-1)!;
    expect(mark('enough', 40).mark).toContain('ico-mark-enough');
    expect([mark('thin', 18).mark.includes('ico-mark-thin'), mark('thin', 18).value, mark('thin', 18).unit]).toEqual([true, '~18', 'cm']);
    expect(mark('thin', 18).said).toBe('thin snow, the meadows or the runs only: about 18 cm at the top');
    expect(mark('out', 6).said).toBe('too thin to ride: about 6 cm at the top');
    // The bottom's snow is never a chip: the opened card says it.
    const withBottom = factChips(2, facts({ base: { heightM: 690, depthCm: 3 } }), snow({ depthCm: 40, depthState: 'enough' }), 1.67);
    expect(withBottom.some((c) => c.mark.includes('ico-base'))).toBe(false);
    // Piste: no mark, depth isn't scored there. A run from before #241: none either.
    expect(factChips(2, facts(), snow({ depthCm: 40, depthState: 'enough' }), undefined, null, false, false, undefined, false).some((c) => c.mark.includes('ico-mark'))).toBe(false);
    expect(factChips(2, facts(), snow(), undefined).some((c) => c.mark.includes('ico-mark'))).toBe(false);
  });

  it('says each number’s unit small after it: "cm" on snow, "km/h" on wind and gusts, "mm" on rain (#234)', () => {
    const units = (chips: { value: string; unit?: string }[]) => chips.filter((c) => c.value).map((c) => `${c.value}${c.unit ? ` ${c.unit}` : ''}`);
    expect(units(factChips(2, facts({ snowingCm: 4 }), snow({ depthCm: 3, depthState: 'out' }), undefined))).toEqual(['4 cm', '12 cm', '22 km/h', '−6°', '~3 cm']);
    expect(units(factChips(2, facts(), snow({ newSnowOnCrust: true }), undefined))[1]).toBe('12 cm');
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

  it('shows the top as measured where a station anchors it: no "~", a stake on the peak, the reading in the words (#234, #241)', () => {
    const reading = { source: 'synop', stationId: '11916', name: 'Chopok', elevM: 1995, depthCm: 63, at: '2026-12-11T06:00:00.000Z', role: 'anchor', anchored: true } as const;
    // Our depth run forward from the reading: 67 cm, not the 63 read in the morning.
    const measured = factChips(2, facts(), snow({ depthCm: 67, depthState: 'enough' }), undefined, null, false, false, reading).at(-1)!;
    expect([measured.value, measured.unit]).toEqual(['67', 'cm']);
    expect(measured.mark).toContain('ico-mark-enough');
    expect(measured.mark).toContain('M10 5.5V1');
    expect(measured.said).toBe('enough snow: 67 cm at the top, run forward from Chopok’s 63 cm, Fri 11 Dec (SYNOP)');
    // A check, or a reading far from our model, leaves the mark as our model's.
    for (const other of [{ ...reading, role: 'check', anchored: false } as const, { ...reading, anchored: false, far: true } as const]) {
      const chip = factChips(2, facts(), snow({ depthCm: 40, depthState: 'enough' }), undefined, null, false, false, other).at(-1)!;
      expect([chip.value, chip.said]).toEqual(['~40', 'enough snow: about 40 cm at the top']);
      expect(chip.mark).not.toContain('M10 5.5V1');
    }
  });

  it('lists only the readings that don’t anchor in an opened card: an anchoring one is in the top’s or bottom’s own line (#241)', () => {
    const n = { source: 'synop', stationId: '11735', name: 'Praděd', elevM: 1490, depthCm: 45, at: '2026-12-09T06:00:00.000Z', role: 'anchor', anchored: true } as const;
    const s = { spotId: 'praded' };
    expect(readingNotes(s, { stations: { praded: { top: n, base: n } } })).toEqual([]);
    const far = { ...n, anchored: false, far: true } as const;
    const check = { ...n, role: 'check', anchored: false } as const;
    expect(readingNotes(s, { stations: { praded: { top: check, base: far } } })).toEqual([check, far]);
    // Without its height's own line on the card (piste, a run before #241), an anchoring one stays listed (#242 review).
    expect(readingNotes(s, { stations: { praded: { top: n, base: n } } }, { top: false, bottom: true })).toEqual([n]);
    expect(readingNotes(s, { stations: { praded: { top: n, base: n } } }, { top: false, bottom: false })).toEqual([n, n]);
    expect(readingNotes(s, { stations: {} })).toEqual([]);
    expect(readingNotes(s, {})).toEqual([]);
  });

  it('says the bottom’s snow in the opened card: approximate, or run forward from its station (#241)', () => {
    const s = { spotId: 'szrenica', date: '2026-12-11' };
    const f = (base?: NonNullable<DayFacts['base']>) => ({ szrenica: { '2026-12-11': facts(base ? { base } : {}) } });
    expect(bottomLine(s, { facts: f({ heightM: 690, depthCm: 20, snowFromM: 950 }) })).toBe('~20 cm at the bottom, 690 m, snow down to ~950 m');
    const reading = { source: 'chmi', stationId: '0-203-0-11606', name: 'Harrachov', elevM: 675, depthCm: 14, at: '2026-12-09T06:00:00.000Z', role: 'anchor', anchored: true } as const;
    expect(bottomLine(s, { facts: f({ heightM: 690, depthCm: 20 }), stations: { szrenica: { base: reading } } })).toBe(
      '20 cm at the bottom, 690 m: run forward from Harrachov’s 14 cm, Wed 9 Dec (ČHMÚ)',
    );
    expect(bottomLine(s, { facts: f() })).toBeNull();
  });

  it('lists the top’s snow right after the failed rules and safety notes, the rest after it (#241)', () => {
    const s = { reasons: ['too windy', 'avalanche danger 2', '12 cm new in 24 h', 'snow 40 cm at the top', 'sunny'], failedRules: 1, notes: 1 };
    expect(reasonOrder(s)).toEqual([0, 1, 3, 2, 4]);
    // Without one (piste): as scoring put them.
    expect(reasonOrder({ ...s, reasons: ['avalanche danger 2', 'sunny'], failedRules: 0 })).toEqual([0, 1]);
    // The top's icon on its line, the stake on the peak when it ran forward from a reading.
    expect(reasonIcon('snow 40 cm at the top')).toBe('top');
    expect(reasonIcon('snow 67 cm at the top (run forward from Chopok’s 63 cm, 1995 m, Fri 11 Dec, SYNOP)')).toBe('top-measured');
  });

  it('picks each icon from its number: sun, cloud, snowing, rain; calm, strong, gusts; cold, thaw', () => {
    const kinds = (f: DayFacts) => factChips(1, f, undefined, undefined).map((c) => c.mark.match(/ico-(\w+)/)?.[1] ?? 'ava');
    expect(kinds(facts({ cloudPct: 10, windKmh: 8, tempMinC: -14 }))).toEqual(['ava', 'sun', 'calm', 'cold']);
    expect(kinds(facts({ cloudPct: 90, windKmh: 45, tempMaxC: 3 }))).toEqual(['ava', 'cloudy', 'strong', 'thaw']);
    expect(kinds(facts({ snowingCm: 6, gustKmh: 65 }))).toEqual(['ava', 'snowing', 'gust', 'temp']);
    expect(kinds(facts({ rainMm: 2 }))).toEqual(['ava', 'rain', 'breeze', 'temp']);
  });

  it('picks the sky from the sunniest stretch’s share of sun where the run has it, not the cloud (#264)', () => {
    const sky = (over: Partial<DayFacts>) => factChips(1, facts(over), undefined, undefined)[1]!;
    // 95% total cloud, 80% sun at the top: sunny.
    expect(sky({ cloudPct: 95, sunPct: 80 }).mark).toContain('ico-sun"');
    expect(sky({ cloudPct: 95, sunPct: 80 }).said).toBe('sunny, sunniest 10:00–14:00');
    expect(sky({ cloudPct: 10, sunPct: 75 }).mark).toContain('ico-sun"');
    expect(sky({ cloudPct: 10, sunPct: 74 }).mark).toContain('ico-partly"');
    expect(sky({ cloudPct: 10, sunPct: 40 }).mark).toContain('ico-partly"');
    // Cloudy: the figure, said as sun.
    const grey = sky({ cloudPct: 10, sunPct: 39 });
    expect([grey.mark.includes('ico-cloudy"'), grey.value, grey.said]).toEqual([true, '39%', 'cloudy, 39% sun']);
    // A run from before it, or a day without sun data: the cloud as before.
    expect(sky({ cloudPct: 90 }).said).toBe('cloudy, 90% cloud');
    expect(sky({ cloudPct: 90, sunPct: null }).said).toBe('cloudy, 90% cloud');
  });

  it('draws above the clouds with its own icon and says so, with the sunniest hours when there are some (#264)', () => {
    const chip = factChips(1, facts({ cloudPct: 95, sunPct: 75, aboveClouds: true, sunFrom: 10, sunTo: 13 }), undefined, undefined)[1]!;
    expect(chip.mark).toContain('ico-above-clouds');
    expect([chip.value, chip.said]).toEqual(['10–13', 'sunny above the clouds, sunniest 10:00–13:00']);
    const noHours = factChips(1, facts({ cloudPct: 95, sunPct: 75, aboveClouds: true, sunFrom: null, sunTo: null }), undefined, undefined)[1]!;
    expect([noHours.mark.includes('ico-above-clouds'), noHours.said]).toEqual([true, 'sunny above the clouds']);
    // The note groups with the sun on an opened card.
    expect(reasonIcon('above the clouds')).toBe('sun');
  });

  it('shows a loaded crust before any fresh snow: an avalanche warning sign, never hidden (#177 review)', () => {
    // The side's snow is the third chip (#241), after the avalanche level and the sky.
    expect(factChips(2, facts(), snow({ newSnowOnCrust: true }), undefined)[2]!.said).toBe('12 cm of new snow on a crust: poor bonding');
    expect(factChips(2, facts(), snow({ freshCm: 0, crust: true }), undefined)[2]!.said).toBe('a crust on top');
    expect(factChips(2, facts(), snow({ freshCm: 8, quality: 'light' }), undefined)[2]!.mark).toContain('ico-light');
  });

  it('takes the snow of the side the score is for, and leaves out what the run doesn’t have', () => {
    const s = { spotId: 'praded', date: '2026-11-30', avalancheLevel: 3, side: 'S', reasons: [] as string[] } as Score;
    const v = { facts: { praded: { '2026-11-30': facts({ snow: { N: snow({ freshCm: 30 }), S: snow({ freshCm: 4 }) } }) } }, driveHours: {} };
    expect(said(chipsFor(s, v))[2]).toBe('4 cm fresh, medium');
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

  it('puts lift powder’s light, a missing temperature and the surface with the weather and the snow, so they group there (#255)', () => {
    expect(reasonIcon('clear')).toBe('sun');
    expect(reasonIcon('overcast, flat light')).toBe('sun');
    expect(reasonIcon('no temperature data')).toBe('temp');
    expect(reasonIcon('surface: old')).toBe('fresh');
    // About the crowd, not the snow: with the rest.
    expect(reasonIcon('a weekday: fewer people on the fresh snow')).toBe('dot');
  });

  it('gives what’s open its lift icon, the untracked bonus its own, and leaves piste’s size without a status a dot (#255)', () => {
    for (const r of ['no lift to the top running', 'no lifts running', 'resort closed', 'no lifts running, status of Mon 14 Dec', '2.1 of 12 km open, 4 of 9 lifts', '~2.1 of 12 km open (3 of 17 routes), 4 of 9 lifts']) {
      expect(reasonIcon(r), r).toBe('lift');
    }
    expect(reasonIcon('routes still closed under a running top lift: untracked')).toBe('untracked');
    expect(reasonIcon('routes still closed under a running top lift: untracked, status of Mon 14 Dec')).toBe('untracked');
    expect(reasonIcon('12 km of pistes, 9 lifts')).toBe('dot');
    expect(reasonIcon('check which pistes and lifts are open')).toBe('dot');
  });
});

describe('an opened card’s groups (#255)', () => {
  const line = (kind: Icon, html: string): Line => ({ kind, html });
  it('lists safety, snow, weather, lifts, the rest, a list each, the lift block ending the lifts, each group in the order given', () => {
    const lines = [line('dot', 'a'), line('car', 'b'), line('lift', 'c'), line('temp', 'd'), line('fresh', 'e'), line('avalanche', 'f'), line('top', 'g'), line('sun', 'h'), line('untracked', 'i')];
    const html = groupedLines(lines, '<ul class="lifts">block</ul>');
    expect([...html.matchAll(/<span>(\w)<\/span>|(block)/g)].map((m) => m[1] ?? m[2])).toEqual(['f', 'e', 'g', 'd', 'h', 'c', 'i', 'block', 'a', 'b']);
    expect(html.match(/<ul class="reasons icons">/g)).toHaveLength(5);
  });

  it('leaves a group without lines out, and puts the lift block where the lifts would be', () => {
    expect(groupedLines([line('sun', 'x'), line('car', 'y')], '<ul>block</ul>')).toMatch(/^<ul class="reasons icons"><li>.*<span>x<\/span><\/li><\/ul><ul>block<\/ul><ul class="reasons icons"><li>.*<span>y<\/span><\/li><\/ul>$/);
    expect(groupedLines([])).toBe('');
  });

  it('puts the rules that put the spot out first, in a list of their own, whatever their icon (#255 review)', () => {
    const html = groupedLines([line('fresh', 'a'), { kind: 'temp', html: 'b', lead: true }, line('avalanche', 'c'), { kind: 'dot', html: 'd', lead: true }]);
    expect([...html.matchAll(/<span>(\w)<\/span>/g)].map((m) => m[1])).toEqual(['b', 'd', 'c', 'a']);
    expect(html).toMatch(/^<ul class="reasons icons"><li>.*<span>b<\/span><\/li><li>.*<span>d<\/span><\/li><\/ul><ul/);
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

describe('what’s open (#252)', () => {
  // Czarna Góra's status of Mon 14 Dec, 08:12, cut down.
  const st: LiftStatus = {
    at: '2026-12-14T07:12:00.000Z',
    reportAt: '2026-12-14T07:12:00.000Z',
    status: 'open',
    lifts: {
      open: 4,
      total: 9,
      list: [
        { name: 'Luxtorpeda', open: true, top: true },
        { name: 'Żmija', open: false, top: true },
        { name: 'Baba', open: true, top: false },
      ],
    },
    routes: {
      open: 3,
      total: 17,
      openKm: 2.1,
      totalKm: 12,
      list: [
        { name: 'Trasa A', open: false, difficulty: 'difficult' },
        { name: 'Trasa B', open: true, difficulty: 'intermediate' },
      ],
    },
  };
  const v = { facts: { czarna: { '2026-12-14': facts(), '2026-12-15': facts() } }, liftStatus: { czarna: st } };
  const score = (mode: Score['mode'], date = '2026-12-14', reasons: string[] = []) => ({ spotId: 'czarna', date, mode, avalancheLevel: null, reasons }) as unknown as Score;

  it('gives piste a lift chip in the snowpack mark’s place, lifts open of all only, then a routes chip with the km open', () => {
    const chips = chipsFor(score('piste'), v);
    const [lift, routes] = chips.slice(-2) as [Chip, Chip];
    expect(lift.mark).toContain('ico-lift');
    expect([lift.value, lift.unit, lift.stale]).toEqual(['4/9', undefined, undefined]);
    expect(lift.said).toBe('4 of 9 lifts open (LiftRadar)');
    expect(routes.mark).toContain('ico-piste');
    expect([routes.value, routes.unit, routes.stale]).toEqual(['2.1', 'km', undefined]);
    expect(routes.said).toBe('2.1 of 12 km of pistes open (LiftRadar)');
    expect(chipRow([lift, routes])).toContain('<span class="num"><b>2.1</b><small>km</small></span>');
  });

  it('leaves the temperature off piste’s row, and only there', () => {
    expect(said(chipsFor(score('piste'), v)).join(' ')).not.toMatch(/°C/);
    expect(said(chipsFor(score('piste'), { facts: v.facts })).join(' ')).not.toMatch(/°C/);
    for (const mode of ['lift', 'splitboard', 'dog'] as const) expect(said(chipsFor(score(mode), v)).join(' ')).toContain('-6 to -2 °C');
  });

  it('gives the routes chip routes open of all when no km is given', () => {
    const noKm = { ...v, liftStatus: { czarna: { ...st, routes: { ...st.routes, openKm: null, open: 1, total: 5 } } } };
    const routes = chipsFor(score('piste'), noKm).at(-1)!;
    expect([routes.value, routes.unit]).toEqual(['1/5', undefined]);
    expect(routes.said).toBe('1 of 5 routes open (LiftRadar)');
    // No total km: the km alone.
    const noTotal = { ...v, liftStatus: { czarna: { ...st, routes: { ...st.routes, totalKm: null } } } };
    expect(chipsFor(score('piste'), noTotal).at(-1)!.said).toBe('2.1 km of pistes open (LiftRadar)');
  });

  it('greys a carried status’s chips and says its day; none past the carry, nor without a status', () => {
    const [lift, routes] = chipsFor(score('piste', '2026-12-15'), v).slice(-2) as [Chip, Chip];
    for (const chip of [lift, routes]) {
      expect(chip.stale).toBe(true);
      expect(chip.said).toMatch(/\(LiftRadar\), status of Mon 14 Dec$/);
      expect(chipRow([chip])).toContain('<span class="fact muted" role="img"');
    }
    expect(said(chipsFor(score('piste', '2026-12-17'), v)).join(' ')).not.toMatch(/LiftRadar/);
    expect(said(chipsFor(score('piste'), { facts: v.facts })).join(' ')).not.toMatch(/LiftRadar/);
  });

  it('puts no untracked chip on lift powder’s row, nor a lift chip; its reason line has the icon instead', () => {
    const reason = 'routes still closed under a running top lift: untracked';
    const withSnow = { ...v, facts: { czarna: { '2026-12-14': facts({ snow: { flat: snow() } }) } } };
    const chips = chipsFor(score('lift', '2026-12-14', [reason]), withSnow);
    expect(chips.some((c) => c.mark.includes('ico-untracked') || c.mark.includes('ico-lift'))).toBe(false);
    expect(reasonIcon(reason)).toBe('untracked');
  });

  it('tells open from closed by the icon: a tick on the open, a cross on the closed, the counts keep the plain icon (#255)', () => {
    const block = liftBlock(score('dog'), v);
    expect(block).toContain('ico-lift"');
    expect(block).toMatch(/<li><svg class="ico ico-lift-open"[^>]*>.*<\/svg><span>Luxtorpeda, Baba<\/span><\/li>/);
    expect(block).toMatch(/<li><svg class="ico ico-piste-open"[^>]*>.*<\/svg><span>Trasa B<\/span><\/li>/);
    expect(block).toMatch(/<li class="muted"><svg class="ico ico-lift-closed"[^>]*>.*<\/svg><span>Żmija<\/span><\/li>/);
    expect(block).toMatch(/<li class="muted"><svg class="ico ico-piste-closed"[^>]*>.*<\/svg><span>Trasa A<\/span><\/li>/);
    expect(icon('lift-open')).not.toBe(icon('lift-closed'));
  });

  it('lists the lifts and routes in an opened card: the counts, the open ones, the closed ones muted, the source and its time', () => {
    const block = liftBlock(score('dog'), v);
    expect(block).toMatch(/^<ul class="reasons icons lifts"><li><svg class="ico ico-lift"[^>]*>.*<\/svg><span>Lifts 4\/9 · routes 3\/17<\/span><\/li>/);
    expect(block).toContain('<span>Luxtorpeda, Baba</span></li><li><svg class="ico ico-piste-open"');
    expect(block).toContain('<span>Trasa B</span></li><li class="muted"><svg class="ico ico-lift-closed"');
    expect(block).toContain('<span>Żmija</span></li><li class="muted"><svg class="ico ico-piste-closed"');
    expect(block).toContain('<span>Trasa A</span></li>');
    expect(block).toContain('<li class="muted"><svg class="ico ico-dot" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="2.2"/></svg><span><a href="https://liftradar.eu" target="_blank" rel="noopener">LiftRadar 08:12 ↗</a></span></li></ul>');
  });

  it('says a carried status’s day, a missing report time, and draws nothing without a status that day', () => {
    expect(liftBlock(score('splitboard', '2026-12-16'), v)).toContain('<span>Lifts 4/9 · routes 3/17 <span class="muted">(status of Mon 14 Dec)</span></span>');
    expect(liftBlock(score('dog'), { liftStatus: { czarna: { ...st, reportAt: null } } })).toContain('>LiftRadar, no report time ↗</a>');
    // The sources LiftRadar's licence asks to credit, linked by host after it (#252 review).
    const credited = { liftStatus: { czarna: { ...st, credits: ['https://www.kitzsteinhorn.at/', 'https://www.intermaps.com/'] } } };
    expect(liftBlock(score('dog'), credited)).toContain(
      'LiftRadar 08:12 ↗</a> · data: <a href="https://www.kitzsteinhorn.at/" target="_blank" rel="noopener">kitzsteinhorn.at</a>, <a href="https://www.intermaps.com/" target="_blank" rel="noopener">intermaps.com</a></span>',
    );
    expect(liftBlock(score('dog', '2026-12-17'), v)).toBe('');
    expect(liftBlock(score('dog'), {})).toBe('');
  });
});
