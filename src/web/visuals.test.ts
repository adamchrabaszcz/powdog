import { describe, expect, it } from 'vitest';
import { gauge, layers, likelyCm, reasonIcon, scoreBar, worthLine } from './visuals.ts';

// The phone page's pictures (#174), each on its own.

describe('snow layers', () => {
  it('stacks one layer up to 20 cm, two up to 40, three above', () => {
    expect([0, 1, 20, 21, 40, 41, 90].map(layers)).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });

  it('takes the middle of the low and high figures, or the one figure there is', () => {
    expect(likelyCm({ lo: 19, hi: 45 })).toBe(32);
    expect(likelyCm({ lo: null, hi: null, cm: 23.6 })).toBe(24);
  });
});

describe('the gauge', () => {
  it('is green from the worth-going score, tan below, and named for screen readers', () => {
    expect(gauge(70, 48)).toContain('stroke="var(--high)" stroke-width="8"');
    expect(gauge(69, 48)).toContain('stroke="var(--accent)"');
    expect(gauge(69, 48)).toContain('role="img" aria-label="score 69 of 100"');
    // An empty score draws only the track and the 70 tick.
    expect(gauge(0, 48).match(/<circle/g)).toHaveLength(1);
  });

  it('says how far from worth going', () => {
    expect(worthLine(70)).toBe('Worth going');
    expect(worthLine(57)).toBe('13 short of worth going');
  });
});

describe('a score as a bar', () => {
  it('fills to the score in its confidence colour, a near miss hollow, the 70 line on both', () => {
    expect(scoreBar(50, 'high')).toContain('<rect x="0" y="2" width="100" height="12" rx="6" fill="var(--high)"/>');
    expect(scoreBar(74, 'low', true)).toContain('fill="none" stroke="var(--muted)"');
    expect(scoreBar(74, 'low', true)).toContain('aria-label="would score 74"');
    // A near miss out for a fact has no score it could have had: the track and the line only.
    expect(scoreBar(null, 'low', true).match(/<rect/g)).toHaveLength(1);
    for (const bar of [scoreBar(50, 'high'), scoreBar(null, 'low', true)]) expect(bar).toContain('<path d="M140 0V16"');
  });
});

describe('reason icons', () => {
  it('finds the avalanche line first, then the weather, the cold, the snow and the drive', () => {
    expect(reasonIcon('avalanche danger 3: too much new snow')).toBe('avalanche');
    expect(reasonIcon('sunny from 10:00, light wind')).toBe('sun');
    expect(reasonIcon('−4 °C: firm, not icy')).toBe('temp');
    expect(reasonIcon('a little fresh snow: 3 cm')).toBe('snow');
    expect(reasonIcon('about 2 h drive: a long day trip')).toBe('car');
    expect(reasonIcon('a weekday')).toBe('dot');
  });
});
