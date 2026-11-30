import { describe, expect, it } from 'vitest';
import type { Mode, Score } from '../core/scoring/index.ts';
import type { LatestView } from '../core/serve.ts';
import { renderMenu, renderProblem } from './render.ts';

// The menu bar's text (#25): the best pick in the title, never shown as current when out of date.

const NOW = Date.parse('2026-11-30T12:00:00Z');
const score = (spotId: string, value: number, mode: Mode): Score => ({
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
});
const view = (over: Partial<LatestView> = {}): LatestView => ({
  runAt: '2026-11-30T10:17:00.000Z',
  ageHours: 1.7,
  outOfDate: false,
  spotNames: { praded: 'Praděd', czarna: 'Czarna Góra' },
  problems: [],
  homeBase: true,
  modes: {
    lift: [{ date: '2026-11-30', picks: [score('praded', 55, 'lift')], nearMisses: [], best: 'praded' }],
    splitboard: [{ date: '2026-11-30', picks: [], nearMisses: [], best: null }],
    dog: [{ date: '2026-11-30', picks: [score('czarna', 71, 'dog')], nearMisses: [], best: 'czarna' }],
  },
  ...over,
});

describe('renderMenu', () => {
  it('puts the best pick across the modes in the title, the run in Warsaw time below', () => {
    const [title, , runLine] = renderMenu(view(), 'live', NOW).split('\n');
    expect(title).toBe('🐕 Czarna Góra 71');
    expect(runLine).toMatch(/^Run Mon 11:17 \(Warsaw time\), 1.7 h ago · live/);
  });

  it('keeps the avalanche note first under each pick, and no stray SwiftBar options', () => {
    const lines = renderMenu(view(), 'live', NOW).split('\n');
    const at = lines.findIndex((l) => l.startsWith('Czarna Góra'));
    expect(lines[at + 1]).toBe('--avalanche level not available: check the bulletin before going');
    expect(lines[at + 2]).toBe('--sunny / calm'); // a | would start SwiftBar options
  });

  it('never shows an out-of-date run as current: its age in the title and a warning', () => {
    const menu = renderMenu(view({ outOfDate: true, ageHours: 9.4 }), 'live', NOW);
    expect(menu.split('\n')[0]).toBe('powdog ⚠ 9 h');
    expect(menu).toMatch(/Out of date/);
  });

  it('says when nothing is worth going for', () => {
    const none = view({ modes: { lift: [], splitboard: [{ date: '2026-11-30', picks: [], nearMisses: [], best: null }], dog: [] } });
    const menu = renderMenu(none, 'live', NOW);
    expect(menu.split('\n')[0]).toBe('powdog –');
    expect(menu).toMatch(/nothing worth going for/);
  });
});

describe('renderProblem', () => {
  it('shows a short title and the reason in the menu', () => {
    expect(renderProblem('Access refused the token', 'Create a new one').split('\n').slice(0, 3)).toEqual(['powdog ⚠', '---', 'Access refused the token']);
  });
});
