import { describe, expect, it } from 'vitest';
import { personalise } from '../core/personal.ts';
import type { Mode, Ranking, Score } from '../core/scoring/index.ts';
import type { LatestView } from '../core/serve.ts';
import { DEFAULT_SCORING } from '../core/scoring/index.ts';
import { WORTH_GOING_FROM, confidenceCircle, renderMenu, renderProblem } from './render.ts';

// The menu bar's text (#25, #94): the best pick and its day in the title, one line per mode and day,
// never shown as current when out of date.

const NOW = Date.parse('2026-11-30T12:00:00Z');
const score = (spotId: string, value: number, mode: Mode, over: Partial<Score> = {}): Score => ({
  spotId,
  date: '2026-11-30',
  mode,
  score: value,
  excluded: false,
  scoreIfAllowed: null,
  failedRules: 0,
  facts: 0,
  notes: 1,
  confidence: 'high',
  confidenceWhy: null,
  avalancheLevel: 'unknown',
  reasons: ['avalanche level not available: check the bulletin before going', 'sunny | calm'],
  ...over,
});
const view = (over: Partial<LatestView> = {}): LatestView => ({
  runAt: '2026-11-30T10:17:00.000Z',
  ageHours: 1.7,
  outOfDate: false,
  spotNames: { praded: 'Praděd', czarna: 'Czarna Góra', snieznik: 'Śnieżnik' },
  problems: [],
  homeBase: true,
  modes: {
    lift: [{ date: '2026-11-30', picks: [score('praded', 55, 'lift')], nearMisses: [], best: 'praded' }],
    splitboard: [{ date: '2026-11-30', picks: [], nearMisses: [], best: null }],
    dog: [
      { date: '2026-11-30', picks: [score('czarna', 68, 'dog'), score('praded', 64, 'dog', { confidence: 'medium' })], nearMisses: [], best: 'czarna' },
      { date: '2026-12-01', picks: [score('snieznik', 66, 'dog', { date: '2026-12-01', confidence: 'low' })], nearMisses: [], best: 'snieznik' },
    ],
    piste: [{ date: '2026-11-30', picks: [score('praded', 50, 'piste')], nearMisses: [], best: 'praded' }],
  },
  ...over,
});
const lines = (menu: string) => menu.split('\n');
/** The lines shown without opening a submenu: no "--" prefix, except the "---" separator itself. */
const topLevel = (menu: string) => lines(menu).filter((l) => l === '---' || !l.startsWith('--'));
// The confidence circle: ANSI green, yellow, red; outline, or filled from the alert bar (70); then back
// to the default text colour only (39), so a highlighted line's colour carries on after it.
const GREEN = '\x1b[32m○\x1b[39m';
const YELLOW = '\x1b[33m○\x1b[39m';
const RED = '\x1b[31m○\x1b[39m';
// Options of a pick line, which opens a submenu.
const PICK = 'font=Menlo size=13 ansi=true refresh=true';

/** SwiftBar nesting depth: two dashes per level; "---", "-----" are separators, not items. */
const depth = (l: string) => (/^(--)*---$/.test(l) ? -1 : (l.match(/^(?:--)*/)![0].length / 2));

describe('confidenceCircle', () => {
  it('is green, yellow or red by confidence: an outline, filled from the score a pick alert needs', () => {
    expect(confidenceCircle({ confidence: 'high', score: 69 })).toBe(GREEN);
    expect(confidenceCircle({ confidence: 'high', score: 70 })).toBe('\x1b[32m●\x1b[39m');
    expect(confidenceCircle({ confidence: 'medium', score: 90 })).toBe('\x1b[33m●\x1b[39m');
    expect(confidenceCircle({ confidence: 'low', score: 40 })).toBe(RED);
  });

  it('uses the alert bar from the scoring config, one number for both (#94 review)', () => {
    expect(WORTH_GOING_FROM).toBe(DEFAULT_SCORING.alerts.minScore);
  });

  it('takes another bar when given one', () => {
    expect(confidenceCircle({ confidence: 'high', score: 76 }, 80)).toBe('\x1b[32m○\x1b[39m');
  });
});

describe('lines that open a submenu', () => {
  it('each have an action of their own, so SwiftBar 2.1.1 never disables them after a refresh (#512)', () => {
    const miss: Score = { ...score('snieznik', 0, 'dog'), excluded: true, scoreIfAllowed: 60, failedRules: 1, reasons: ['too far'] };
    const snow = [{ range: 'Jeseníky', spotId: 'praded', from: '2026-12-01', until: '2026-12-02', cm: 20, lo: null, hi: null, byModel: {} }];
    const v = view({ snow, problems: ['praded: something missing'], modes: { ...view().modes, splitboard: [{ date: '2026-11-30', picks: [], nearMisses: [miss], best: null }] } });
    const all = lines(renderMenu(v, 'live', NOW));
    const parents = all.filter((l, i) => depth(l) >= 0 && i + 1 < all.length && depth(all[i + 1]!) > depth(l));
    expect(parents.length).toBeGreaterThan(6); // day lines, other picks, near misses, data problems, the snowfall
    expect(parents.some((l) => l.startsWith('❄'))).toBe(true);
    expect(parents.filter((l) => !l.includes('refresh=true'))).toEqual([]);
  });
});

describe('your spots (#268)', () => {
  const tooFar = { excluded: true, scoreIfAllowed: 60, failedRules: 1, reasons: ['too far', 'avalanche level not available: check the bulletin before going'] };
  const favourites = [
    {
      spotId: 'praded',
      days: [
        { date: '2026-11-29', score: score('praded', 90, 'lift', { date: '2026-11-29' }) }, // yesterday: left out
        { date: '2026-11-30', score: score('praded', 55, 'lift') },
        { date: '2026-12-01', score: score('praded', 0, 'dog', { date: '2026-12-01', ...tooFar }) },
      ],
    },
    { spotId: 'snieznik', days: [] },
  ];
  const section = (menu: string) => {
    const all = lines(menu);
    const from = all.indexOf('★ Your spots | size=14');
    return all.slice(from - 1, all.indexOf('🚡 Lift | size=14') - 1);
  };
  const DETAIL = 'color=#333333,#c8c8c8';

  it('is a section after Plan ahead and before the modes: a line per spot opening on its days, each opening on its reasons', () => {
    const name = (n: string) => n.padEnd('Czarna Góra'.length); // the names' column, as the mode lines'
    expect(section(renderMenu(view({ favourites }), 'live', NOW))).toEqual([
      '---',
      '★ Your spots | size=14',
      `Mon 30 Nov  ${name('Praděd')}   55 ${GREEN} 🚡 | ${PICK}`,
      `--Mon 30 Nov  🚡 Lift    55 ${GREEN} ◀ | ${PICK}`,
      '----avalanche level not available: check the bulletin before going | refresh=true',
      '----sunny / calm | refresh=true',
      `----confidence high | ${DETAIL} refresh=true`,
      `--– Tue 1 Dec   🐕 Dog   (60) out | ${DETAIL} font=Menlo size=13 refresh=true`,
      '----too far | refresh=true',
      '----avalanche level not available: check the bulletin before going | refresh=true',
      `----confidence high | ${DETAIL} refresh=true`,
      `            Śnieżnik  not scored in this run yet | ${DETAIL} font=Menlo size=13`,
    ]);
  });

  it('marks no best day from an out-of-date run, nor when every day is out', () => {
    expect(section(renderMenu(view({ favourites, outOfDate: true, ageHours: 9 }), 'live', NOW)).filter((l) => l.includes('◀'))).toEqual([]);
    const allOut = [{ spotId: 'praded', days: [favourites[0]!.days[2]!] }];
    const lines = section(renderMenu(view({ favourites: allOut }), 'live', NOW));
    expect(lines[2]).toBe(`Tue 1 Dec   – Praděd (60) out 🐕 | ${DETAIL} font=Menlo size=13 refresh=true`);
    expect(lines.filter((l) => l.includes('◀'))).toEqual([]);
  });

  it('is left out without favourites, or from a Worker before it', () => {
    expect(renderMenu(view(), 'live', NOW)).not.toContain('Your spots');
    expect(renderMenu(view({ favourites: [] }), 'live', NOW)).not.toContain('Your spots');
  });
});

describe('what’s open, only as the reasons say it (#252)', () => {
  it('shows the lift gate on a near miss and the untracked bonus on a pick, as words, nothing else', () => {
    const miss: Score = { ...score('snieznik', 0, 'lift'), excluded: true, scoreIfAllowed: 70, failedRules: 1, reasons: ['no lift to the top running (status of Mon 30 Nov)'] };
    const pick = score('praded', 80, 'lift', { reasons: ['avalanche level not available: check the bulletin before going', 'routes still closed under a running top lift: untracked'] });
    const menu = renderMenu(view({ modes: { ...view().modes, lift: [{ date: '2026-11-30', picks: [pick], nearMisses: [miss], best: 'praded' }] } }), 'live', NOW);
    expect(menu).toContain('no lift to the top running (status of Mon 30 Nov)');
    expect(menu).toContain('routes still closed under a running top lift: untracked');
    expect(menu).not.toContain('liftradar');
  });
});

describe('renderMenu', () => {
  it('puts the best pick’s day, score and confidence circle in the title, no mode emoji next to the icon', () => {
    const [title, , runLine] = lines(renderMenu(view(), 'live', NOW));
    expect(title).toBe(`Mon · 68 ${GREEN} | ansi=true`); // 68: below the alert bar, not named
    expect(runLine).toMatch(/^Run Mon 11:17 \(Warsaw time\), 1.7 h ago · live/);
  });

  it('names the spot in the title only when it’s worth going: at the alert bar or more, with the filled circle', () => {
    const at = (value: number) => view({ modes: { ...view().modes, dog: [{ date: '2026-11-30', picks: [score('czarna', value, 'dog')], nearMisses: [], best: 'czarna' }] } });
    expect(lines(renderMenu(at(70), 'live', NOW))[0]).toBe('Mon · Czarna Góra 70 \x1b[32m●\x1b[39m | ansi=true');
    expect(lines(renderMenu(at(69), 'live', NOW))[0]).toBe(`Mon · 69 ${GREEN} | ansi=true`);
    // Passed in: another bar changes both the name and the circle.
    expect(lines(renderMenu(at(70), 'live', NOW, null, 75))[0]).toBe(`Mon · 70 ${GREEN} | ansi=true`);
  });

  it('adds the icon to the title only when there is one', () => {
    expect(lines(renderMenu(view(), 'live', NOW, 'aWNvbg=='))[0]).toBe(`Mon · 68 ${GREEN} | image=aWNvbg== ansi=true`);
    expect(lines(renderProblem('Offline', 'Later', 'aWNvbg=='))[0]).toBe('powdog ⚠ | image=aWNvbg==');
  });

  it('shows one line per mode and day, with the day, the best pick of that day and its circle', () => {
    const dog = topLevel(renderMenu(view(), 'live', NOW));
    const at = dog.indexOf('🐕 Dog | size=14');
    // Flush left, days and names lined up; the best bold and bright green (92), the circle keeping its
    // own colour, an arrow at the end.
    const G = '\x1b[92m';
    expect(dog[at + 1]).toBe(`${G}Mon 30 Nov  Czarna Góra   68 \x1b[32m○${G} ◀\x1b[0m | font=Menlo-Bold size=13 ansi=true refresh=true`);
    expect(dog[at + 2]).toBe(`Tue 1 Dec   Śnieżnik      66 ${RED} | ${PICK}`);
    expect(dog[at + 3]).toBe('---'); // the next mode: Praděd's 64 is in the submenu, not stacked here
  });

  it('marks only the pick in the title as the best', () => {
    const menu = renderMenu(view(), 'live', NOW);
    expect(topLevel(menu).filter((l) => l.includes('◀'))).toHaveLength(1);
    expect(menu).toContain(`\nMon 30 Nov  Praděd        55 ${GREEN} | ${PICK}`); // lift: a good day, not the best
  });

  it('keeps the avalanche note first under each pick, the confidence in words after the reasons', () => {
    const all = lines(renderMenu(view(), 'live', NOW));
    const at = all.findIndex((l) => l.includes('◀'));
    expect(all[at + 1]).toBe('--avalanche level not available: check the bulletin before going | refresh=true');
    expect(all[at + 2]).toBe('--sunny / calm | refresh=true'); // a | would start SwiftBar options
    expect(all[at + 3]).toBe('--confidence high | color=#333333,#c8c8c8 refresh=true');
  });

  it('puts the day’s other picks in its submenu, each with its own reasons and confidence', () => {
    const all = lines(renderMenu(view(), 'live', NOW));
    const at = all.findIndex((l) => l.startsWith('--Praděd'));
    expect(all[at - 1]).toBe('-----');
    expect(all[at]).toBe(`--Praděd        64 ${YELLOW} | ${PICK}`);
    expect(all[at + 1]).toBe('----avalanche level not available: check the bulletin before going | refresh=true');
    expect(all[at + 3]).toBe('----confidence medium | color=#333333,#c8c8c8 refresh=true');
  });

  it('puts the nearby spots in the day’s submenu under a grey header, after the other picks and before the near misses (#248)', () => {
    const miss: Score = { ...score('snieznik', 0, 'dog'), excluded: true, scoreIfAllowed: 60, failedRules: 1, reasons: ['too windy'] };
    const nearby = [score('nearhill', 58, 'dog', { confidence: 'low' })];
    const dog = [{ date: '2026-11-30', picks: [score('czarna', 68, 'dog'), score('praded', 64, 'dog', { confidence: 'medium' })], nearMisses: [miss], nearby, best: 'czarna' }];
    const all = lines(renderMenu(view({ spotNames: { ...view().spotNames, nearhill: 'Near Hill' }, modes: { ...view().modes, dog } }), 'live', NOW));
    const header = all.indexOf('--Nearby | color=#333333,#c8c8c8 refresh=true');
    expect(header).toBeGreaterThan(all.findIndex((l) => l.startsWith('--Praděd')));
    expect(all[header + 1]).toBe(`--Near Hill     58 ${RED} | ${PICK}`);
    expect(all[header + 2]).toBe('----avalanche level not available: check the bulletin before going | refresh=true');
    expect(all.findIndex((l) => l.startsWith('--– Śnieżnik (60) out'))).toBeGreaterThan(header);
    // With only nearby spots after the lead, the separator still comes first.
    const alone = [{ date: '2026-11-30', picks: [score('czarna', 68, 'dog')], nearMisses: [], nearby, best: 'czarna' }];
    const menu = lines(renderMenu(view({ spotNames: { ...view().spotNames, nearhill: 'Near Hill' }, modes: { ...view().modes, dog: alone } }), 'live', NOW));
    expect(menu[menu.indexOf('--Nearby | color=#333333,#c8c8c8 refresh=true') - 1]).toBe('-----');
    // Without them, no header.
    expect(renderMenu(view(), 'live', NOW)).not.toContain('Nearby');
  });

  it('lines a nearby spot’s score up with the picks’ when its name is the longest (#248)', () => {
    const nearby = [score('longhill', 58, 'dog')];
    const dog = [{ date: '2026-11-30', picks: [score('czarna', 68, 'dog'), score('praded', 64, 'dog')], nearMisses: [], nearby, best: 'czarna' }];
    const all = lines(renderMenu(view({ spotNames: { ...view().spotNames, longhill: 'A Much Longer Hill Name' }, modes: { ...view().modes, dog } }), 'live', NOW));
    const near = all.find((l) => l.startsWith('--A Much Longer Hill Name'))!;
    const pick = all.find((l) => l.startsWith('--Praděd'))!;
    expect(near.indexOf(' 58 ')).toBe(pick.indexOf(' 64 '));
  });

  it('says why the confidence is lower, in the submenu', () => {
    const v = view({ modes: { ...view().modes, lift: [{ date: '2026-11-30', picks: [score('praded', 55, 'lift', { confidence: 'medium', confidenceWhy: 'models say 8–32 cm' })], nearMisses: [], best: 'praded' }] } });
    expect(renderMenu(v, 'live', NOW)).toContain('--confidence medium: models say 8–32 cm | color=#333333,#c8c8c8 refresh=true');
  });

  it('never shows an out-of-date run as current: its age in the title, a warning, no best marked, avalanche lines marked', () => {
    const menu = renderMenu(view({ outOfDate: true, ageHours: 9.4 }), 'live', NOW, 'aWNvbg==');
    expect(lines(menu)[0]).toBe('powdog ⚠ 9 h | image=aWNvbg==');
    expect(menu).toMatch(/Out of date/);
    expect(menu).not.toContain('◀');
    // Kept with its level, marked not current (ADR 0012); the other reasons as they were.
    expect(menu).toContain('--avalanche level not available: check the bulletin before going (not current, run of Mon 11:17) | color=#333333,#c8c8c8 refresh=true');
    expect(menu).toContain('--sunny / calm | refresh=true\n');
  });

  it('marks a level whose bulletin has ended, by the view’s flag or by its own clock (#186)', () => {
    const leveled = { avalancheLevel: 2 as const, reasons: ['avalanche danger 2', 'sunny | calm'] };
    const lift = [{ date: '2026-11-30', picks: [score('praded', 55, 'lift', leveled)], nearMisses: [], best: 'praded' }];
    const at = (until: string) => view({ modes: { ...view().modes, lift }, avalanche: { praded: { '2026-11-30': { until, expired: false } } } });
    // Served valid at 11:00, shown at 12:00: past its 11:30 end, so expired.
    expect(renderMenu(at('2026-11-30T11:30:00Z'), 'live', NOW)).toContain('--avalanche danger 2 (bulletin for Mon 30 Nov, expired) | color=#333333,#c8c8c8 refresh=true');
    expect(renderMenu(at('2026-11-30T16:00:00Z'), 'live', NOW)).toContain('--avalanche danger 2 | refresh=true\n');
  });

  it('says the base’s snow under a pick’s reasons, and a bulletin rated on part of its heights on the avalanche line (#231)', () => {
    const base = { heightM: 800, depthCm: 0, snowFromM: 1200 };
    const f = { cloudPct: 90, sunFrom: null, sunTo: null, windKmh: 10, gustKmh: 20, tempMinC: -3, tempMaxC: 1, snowingCm: 0, rainMm: 0, snow: {} };
    const rated = { level: 1 as const, lowerM: 1300, upperM: null };
    const facts = { praded: { '2026-11-30': { ...f, base } }, czarna: { '2026-11-30': { ...f, base: { heightM: 700, depthCm: 4 } } } };
    const menu = renderMenu(view({ facts, avalanche: { praded: { '2026-11-30': { until: '2026-11-30T16:00:00Z', expired: false, rated } } } }), 'live', NOW);
    expect(menu).toContain(
      '--avalanche level not available: check the bulletin before going (1 above 1300 m, not rated below: read the bulletin) | refresh=true\n--sunny / calm | refresh=true\n--confidence high | color=#333333,#c8c8c8 refresh=true\n--~ bottom 0 cm (800 m) · snow from ~1200 m | color=#333333,#c8c8c8 refresh=true',
    );
    // Our base reading no snow no longer adds "no snow at the base" (ADR 0017).
    expect(menu).not.toContain('no snow at the base');
    // A spot without a partial band: its line as scoring put it; a day without new snow: no snow line.
    expect(menu).toContain('--avalanche level not available: check the bulletin before going | refresh=true\n--sunny / calm | refresh=true\n--confidence high | color=#333333,#c8c8c8 refresh=true\n--~ bottom 4 cm (700 m) | color=#333333,#c8c8c8 refresh=true');
    // Alongside an ended bulletin's mark, never in its place.
    const leveled = { avalancheLevel: 1 as const, reasons: ['avalanche danger 1', 'sunny | calm'] };
    const lift = [{ date: '2026-11-30', picks: [score('praded', 55, 'lift', leveled)], nearMisses: [], best: 'praded' }];
    const ended = renderMenu(view({ modes: { ...view().modes, lift }, facts, avalanche: { praded: { '2026-11-30': { until: '2026-11-30T11:00:00Z', expired: true, rated } } } }), 'live', NOW);
    expect(ended).toContain('--avalanche danger 1 (bulletin for Mon 30 Nov, expired) (1 above 1300 m, not rated below: read the bulletin) | color=#333333,#c8c8c8 refresh=true');
    // Without the base in the run (before #231): no line.
    expect(renderMenu(view(), 'live', NOW)).not.toContain('~ bottom');
  });

  it('says each station’s reading after the base line, with its source and date, and when it doesn’t anchor (#234)', () => {
    const f = { cloudPct: 90, sunFrom: null, sunTo: null, windKmh: 10, gustKmh: 20, tempMinC: -3, tempMaxC: 1, snowingCm: 0, rainMm: 0, snow: {} };
    const facts = { praded: { '2026-11-30': { ...f, base: { heightM: 800, depthCm: 6 } } } };
    const reading = { source: 'synop', stationId: '11735', name: 'Praděd', elevM: 1490, depthCm: 45, at: '2026-11-30T06:00:00.000Z', role: 'anchor', anchored: true } as const;
    const stations = {
      praded: {
        top: reading,
        base: { ...reading, source: 'chmi', stationId: '0-203-0-11733', name: 'Karlova Studánka', elevM: 795, depthCm: 60, at: '2026-11-28T06:00:00.000Z', anchored: false, far: true },
      } as const,
      czarna: { base: { ...reading, source: 'geosphere', name: 'Valley', elevM: 650, depthCm: 3, role: 'check', anchored: false } as const },
    };
    const menu = renderMenu(view({ facts, stations }), 'live', NOW);
    expect(menu).toContain(
      '--~ bottom 6 cm (800 m) | color=#333333,#c8c8c8 refresh=true\n' +
        '--measured 45 cm · Praděd 1490 m · Mon 30 Nov (SYNOP) | color=#333333,#c8c8c8 refresh=true\n' +
        '--measured 60 cm · Karlova Studánka 795 m · Sat 28 Nov (ČHMÚ) · far from our model | color=#333333,#c8c8c8 refresh=true',
    );
    expect(menu).toContain('measured 3 cm · Valley 650 m · Mon 30 Nov (GeoSphere) · check only | color=#333333,#c8c8c8 refresh=true');
    // A run without readings: none.
    expect(renderMenu(view(), 'live', NOW)).not.toContain('measured');
  });

  it('marks a rule the level failed too, when its bulletin has ended (#190 review)', () => {
    const miss: Score = { ...score('czarna', 0, 'dog'), excluded: true, scoreIfAllowed: 71, failedRules: 1, avalancheLevel: 4, reasons: ['avalanche danger 4: too high for the dog', 'avalanche danger 4'] };
    const dog = [{ date: '2026-11-30', picks: [], nearMisses: [miss], best: null }];
    const menu = renderMenu(view({ modes: { lift: [], splitboard: [], dog, piste: [] }, avalanche: { czarna: { '2026-11-30': { until: '2026-11-30T11:00:00Z', expired: true } } } }), 'live', NOW);
    expect(menu).toContain('----avalanche danger 4: too high for the dog (bulletin for Mon 30 Nov, expired) | color=#333333,#c8c8c8 refresh=true');
    expect(menu).toContain('----avalanche danger 4 (bulletin for Mon 30 Nov, expired) | color=#333333,#c8c8c8 refresh=true');
  });

  it('keeps near misses in the day’s submenu with their safety notes marked, after their failed rules', () => {
    const miss: Score = { ...score('czarna', 0, 'dog'), excluded: true, scoreIfAllowed: 71, failedRules: 1, reasons: ['too far', 'avalanche danger 2'] };
    const v = view({ outOfDate: true, ageHours: 9, modes: { lift: [], splitboard: [], dog: [{ date: '2026-11-30', picks: [], nearMisses: [miss], best: null }], piste: [] } });
    const menu = renderMenu(v, 'live', NOW);
    expect(menu).toContain('Mon 30 Nov  nothing worth going for | font=Menlo size=13 color=#333333,#c8c8c8 refresh=true\n--– Czarna Góra (71) out');
    expect(menu).toContain('----too far | refresh=true\n');
    expect(menu).toContain('----avalanche danger 2 (not current, run of Mon 11:17) | color=#333333,#c8c8c8 refresh=true');
  });

  it('drops days before today in Warsaw: never yesterday’s pick after midnight', () => {
    const yesterday = { date: '2026-11-29', picks: [score('praded', 90, 'lift')], nearMisses: [], best: 'praded' };
    const v = view({ modes: { ...view().modes, lift: [yesterday, ...view().modes.lift] } });
    const menu = renderMenu(v, 'live', NOW);
    expect(lines(menu)[0]).toBe(`Mon · 68 ${GREEN} | ansi=true`); // today’s 68, not yesterday’s 90
    expect(menu).not.toContain('Sun 29 Nov');
  });

  it('says when nothing is worth going for', () => {
    const none = view({ modes: { lift: [], splitboard: [{ date: '2026-11-30', picks: [], nearMisses: [], best: null }], dog: [], piste: [] } });
    const menu = renderMenu(none, 'live', NOW);
    expect(lines(menu)[0]).toBe('powdog –');
    expect(menu).toMatch(/nothing worth going for/);
  });

  describe('a powder day always wins (#106)', () => {
    const piste = [{ date: '2026-11-30', picks: [score('snieznik', 90, 'piste')], nearMisses: [], best: 'snieznik' }];
    const dogAt = (value: number) => [{ date: '2026-11-30', picks: [score('czarna', value, 'dog')], nearMisses: [], best: 'czarna' }];
    const menu = (dogScore: number) => renderMenu(view({ modes: { ...view().modes, dog: dogAt(dogScore), piste } }), 'live', NOW);
    const arrowed = (m: string) => topLevel(m).filter((l) => l.includes('◀'));

    it('keeps a 72 powder pick in the title and with the ◀, over a 90 Piste day', () => {
      const m = menu(72);
      expect(lines(m)[0]).toMatch(/^Mon · Czarna Góra 72 /);
      expect(arrowed(m)).toHaveLength(1);
      expect(m.split('⛷ Piste')[1]).not.toContain('◀');
      expect(m).toContain('⛷ Piste | size=14'); // its own section stays
    });

    it('lets Piste lead when no powder pick is worth going for', () => {
      const m = menu(60);
      expect(lines(m)[0]).toMatch(/^Mon · Śnieżnik 90 /);
      expect(arrowed(m)).toHaveLength(1);
      expect(m.split('⛷ Piste')[1]).toContain('◀');
    });

    describe('after the user’s drive to a tour (#203)', () => {
      // An 85 split day for everyone, made personal: 75 at 4 h from home, 60 at 5.5 h.
      const splitAfter = (hours: number) => {
        const shared = { lift: {}, splitboard: { '2026-11-30': [score('snieznik', 85, 'splitboard')] }, dog: {}, piste: {} } as Ranking;
        const [pick] = personalise(shared, { driveHours: { snieznik: hours } }).splitboard['2026-11-30']!;
        return [{ date: '2026-11-30', picks: [pick!], nearMisses: [], best: 'snieznik' }];
      };
      const pisteAt74 = [{ date: '2026-11-30', picks: [score('praded', 74, 'piste')], nearMisses: [], best: 'praded' }];
      const withSplit = (hours: number) => renderMenu(view({ modes: { ...view().modes, splitboard: splitAfter(hours), piste: pisteAt74 } }), 'live', NOW);

      it('keeps a near tour still worth going, 75, ahead of a 74 Piste day', () => {
        expect(lines(withSplit(4))[0]).toMatch(/^Mon · Śnieżnik 75 /);
      });

      it('lets a 74 Piste day lead when the drive takes the tour under the bar, to 60', () => {
        expect(lines(withSplit(5.5))[0]).toMatch(/^Mon · Praděd 74 /);
      });
    });
  });

  it('leaves the Piste section out when the Worker doesn’t serve it yet', () => {
    const { piste: _, ...older } = view().modes;
    const menu = renderMenu(view({ modes: older as LatestView['modes'] }), 'live', NOW);
    expect(menu).not.toContain('Piste');
    expect(menu).toContain('🐕 Dog | size=14');
  });

  it('says when the drive doesn’t count, for split, dog and piste days (#137, #203)', () => {
    expect(renderMenu(view({ homeBase: false }), 'live', NOW)).toContain('No home base: the drive doesn’t count (split, dog and piste days) | color=#333333,#c8c8c8');
    expect(renderMenu(view(), 'live', NOW)).not.toContain('No home base');
  });
});

describe('the big snowfalls coming, in the menu (#97)', () => {
  const snow = [
    {
      range: 'Masyw Śnieżnika',
      spotId: 'czarna',
      from: '2026-12-03',
      until: '2026-12-04',
      cm: 24,
      lo: 19,
      hi: 31,
      byModel: { ecmwf_ifs: 19, icon_d2: 31 },
    },
  ];

  it('still renders a coming snowfall from a Worker that doesn’t serve Piste yet (#106)', () => {
    const { piste: _, ...older } = view().modes;
    const menu = renderMenu(view({ snow, modes: older as LatestView['modes'] }), 'live', NOW);
    expect(menu).toContain('❄ Masyw Śnieżnika');
    expect(menu).not.toContain('Piste');
  });

  it('puts a line per range between the run and the first mode: where, how much, when', () => {
    const all = lines(renderMenu(view({ snow }), 'live', NOW));
    const at = all.findIndex((l) => l.startsWith('❄'));
    expect(all[at - 1]).toBe('---');
    expect(all[at]).toBe('❄ Masyw Śnieżnika   19–31 cm   Thu–Fri | color=#2f6fb0,#7fb8e8 refresh=true');
    expect(all.findIndex((l) => l.startsWith('🚡'))).toBeGreaterThan(at);
  });

  it('opens on the snowiest spot, each model’s figure, then the best pick per day after it', () => {
    const all = lines(renderMenu(view({ snow }), 'live', NOW));
    const at = all.findIndex((l) => l.startsWith('❄'));
    expect(all.slice(at + 1, at + 5)).toEqual([
      '--Heaviest at Czarna Góra: about 24 cm over Thu 3–Fri 4 (models 19–31 cm). | refresh=true',
      '--ECMWF: 19 cm | color=#333333,#c8c8c8 font=Menlo size=12 refresh=true',
      '--ICON-D2: 31 cm | color=#333333,#c8c8c8 font=Menlo size=12 refresh=true',
      '-----',
    ]);
    // Nothing in the fixture after Fri: the heads-up's own words for that.
    expect(all[at + 5]).toMatch(/^--Too early to name spots after it/);
  });

  it('says in the submenu how many short-range runs bring it, as the heads-up does (#102)', () => {
    const shortRange = { days: {}, twoDays: { czarna: { '2026-12-03': { chancePct: 57, runs: 60 } } } };
    const all = lines(renderMenu(view({ snow, shortRange }), 'live', NOW));
    const at = all.findIndex((l) => l.startsWith('❄'));
    expect(all[at]).toBe('❄ Masyw Śnieżnika   19–31 cm   Thu–Fri | color=#2f6fb0,#7fb8e8 refresh=true'); // the line stays short
    expect(all.slice(at + 1, at + 3)).toEqual(['--Heaviest at Czarna Góra: about 24 cm over Thu 3–Fri 4 (models 19–31 cm). | refresh=true', '--34 of 60 runs bring 15+ cm (57%) | refresh=true']);
  });

  it('words the forecast’s whole storm as the heads-up does: its models, its days, still snowing, and after it from its end (#196)', () => {
    const storm = { from: '2026-12-02', until: '2026-12-04', cm: 48, lo: 47, hi: 57, byModel: { ecmwf_ifs: 47, icon_d2: 57 }, stillSnowing: true };
    // A pick on Fri 4 is inside the storm, so "After it" starts there, at its last day.
    const modes = { ...view().modes, dog: [{ date: '2026-12-04', picks: [score('czarna', 80, 'dog', { date: '2026-12-04' })], nearMisses: [], best: 'czarna' }] };
    const all = lines(renderMenu(view({ snow: [{ ...snow[0]!, storm }], modes }), 'live', NOW));
    const at = all.findIndex((l) => l.startsWith('❄'));
    expect(all.slice(at, at + 4)).toEqual([
      '❄ Masyw Śnieżnika   47–57 cm   Wed–Fri+ | color=#2f6fb0,#7fb8e8 refresh=true',
      '--Heaviest at Czarna Góra: about 48 cm over Wed 2–Fri 4, still snowing on Fri (models 47–57 cm). | refresh=true',
      '--ECMWF: 47 cm | color=#333333,#c8c8c8 font=Menlo size=12 refresh=true',
      '--ICON-D2: 57 cm | color=#333333,#c8c8c8 font=Menlo size=12 refresh=true',
    ]);
    expect(all[at + 6]).toMatch(/^--Fri 4 Dec: 🐕 Czarna Góra 80/);
  });

  it('shows nothing when no big snowfall is coming, or the Worker is from before #97', () => {
    expect(renderMenu(view({ snow: [] }), 'live', NOW)).not.toContain('❄');
    const { snow: _none, ...old } = view();
    expect(renderMenu(old, 'live', NOW)).not.toContain('❄');
  });
});

describe('plan ahead in the menu (#144)', () => {
  const window = { range: 'Masyw Śnieżnika', spotId: 'snieznik', from: '2026-12-10', until: '2026-12-11', chancePct: 57, lo: 5, hi: 41, runs: 51 };
  const planAhead = { at: '2026-11-30T10:17:00.000Z', windows: [window] };
  const READ = '--ECMWF ensemble, read Mon 11:17: a coarse outlook, chances and timing | color=#333333,#c8c8c8 refresh=true';

  it('puts its section under the snowfall lines and above the modes: range, days, chance of 20+ cm', () => {
    const all = lines(renderMenu(view({ planAhead }), 'live', NOW));
    const at = all.indexOf('📅 Plan ahead | size=14');
    expect(all[at - 1]).toBe('---');
    expect(all[at + 1]).toBe('Masyw Śnieżnika · Thu 10–Fri 11 Dec · 57% of 20+ cm | refresh=true');
    expect(all.findIndex((l) => l.startsWith('🚡'))).toBeGreaterThan(at);
  });

  it('opens on a summary: the chance at the spot with the runs counted, their range, when it was read (#148)', () => {
    const all = lines(renderMenu(view({ planAhead }), 'live', NOW));
    const at = all.indexOf('📅 Plan ahead | size=14');
    expect(all.slice(at + 2, at + 5)).toEqual(['--At Śnieżnik: 57% of 51 runs bring 20+ cm | refresh=true', '--Most runs 5–41 cm over the two days | refresh=true', READ]);
  });

  it('gives every submenu line an action, so macOS never draws it disabled and faded (#148)', () => {
    const sub = lines(renderMenu(view({ planAhead }), 'live', NOW)).filter((l) => l.startsWith('--') && !/^-+$/.test(l));
    expect(sub.length).toBeGreaterThan(10);
    expect(sub.filter((l) => !l.endsWith('refresh=true'))).toEqual([]);
  });

  it('says so when nothing is likely, and shows nothing without a fresh plan ahead or from an older Worker', () => {
    const none = lines(renderMenu(view({ planAhead: { ...planAhead, windows: [] } }), 'live', NOW));
    // From day 4 of the read (Mon 30 Nov): Thu 3 Dec, so it never contradicts a ❄ line for days 1–3 (#145 review).
    expect(none).toContain('📅 Plan ahead: no 20+ cm likely from Thu 3 Dec | color=#333333,#c8c8c8 refresh=true');
    expect(none).toContain(READ);
    expect(renderMenu(view({ planAhead: null }), 'live', NOW)).not.toContain('📅');
    expect(renderMenu(view(), 'live', NOW)).not.toContain('📅');
  });
});

describe('model coverage in the menu (#98)', () => {
  const coverage = [
    { spotId: 'praded', model: 'icon_d2' as const, kind: 'area' as const },
    { spotId: 'czarna', model: 'icon_d2' as const, kind: 'area' as const },
  ];

  it('shows known gaps once under "Model coverage", not counted as data problems', () => {
    const all = lines(renderMenu(view({ coverage, problems: ['snieznik: rain from gfs_seamless has 3 of 48 hours missing'] }), 'live', NOW));
    expect(all).toContain('Data problems (1) | color=#333333,#c8c8c8 refresh=true');
    const at = all.indexOf('Model coverage | color=#333333,#c8c8c8 refresh=true');
    expect(all[at + 1]).toBe("--ICON-D2 doesn't cover Praděd, Czarna Góra (outside its area); the other models are used there | color=#333333,#c8c8c8 refresh=true");
  });

  it('shows no data problems item when the only gaps are known, and works with a Worker from before it', () => {
    const menu = renderMenu(view({ coverage }), 'live', NOW);
    expect(menu).not.toContain('Data problems');
    expect(menu).toContain('Model coverage');
    const { coverage: _none, ...old } = view();
    expect(renderMenu(old, 'live', NOW)).not.toContain('Model coverage');
  });
});

describe('renderProblem', () => {
  it('shows a short title and the reason in the menu', () => {
    expect(lines(renderProblem('Access refused the token', 'Create a new one')).slice(0, 3)).toEqual(['powdog ⚠', '---', 'Access refused the token']);
  });
});
