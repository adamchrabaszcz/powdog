// How a run rides each cell (#337, ADR 0024): how much it likes the cell (its cover factor) and how much speed the
// cell takes (friction), from the masks and the snow's depth over the dwarf pine. No I/O.

import { type Masks, TRAIL } from './masks.ts';
import type { ToursSettings } from './settings.ts';

export interface Cover {
  /** How much a run likes going into a cell: 1 is open snow. */
  factor: Float32Array;
  /** Friction as a slope: speed is lost on anything flatter. */
  friction: Float32Array;
}

/** The share of the dwarf pine sticking out of the snow, 0–1. */
export const scrubOut = (snowCm: number, scrubHeightCm: number) => Math.max(0, Math.min(1, 1 - snowCm / scrubHeightCm));

export function coverOf(m: Masks, s: Pick<ToursSettings, 'cover' | 'friction' | 'snowCm'>): Cover {
  const n = m.trail.length;
  const out = scrubOut(s.snowCm, s.friction.scrubHeightCm);
  const frictionScrub = s.friction.snow + (s.friction.scrubBare - s.friction.snow) * out;
  const c = s.cover;
  const factor = new Float32Array(n);
  const friction = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const tr = m.trail[i]!;
    // OSM says only "forest", not how thick
    if (m.corridor[i] && !tr) factor[i] = c.corridor;
    else if (tr === TRAIL.skitour) factor[i] = c.skitour; // skied both ways
    else if (tr === TRAIL.piste) factor[i] = c.piste;
    else if (m.forest[i]) factor[i] = tr ? c.forestOnTrail : c.forest;
    else if (m.scrub[i]) factor[i] = tr ? c.scrubOnTrail : 1 - c.scrubBareCut * out; // buried pine rides like open snow
    else if (m.town[i]) factor[i] = c.town;
    else factor[i] = tr ? c.trail : 1;
    if (tr || m.corridor[i]) friction[i] = s.friction.snow;
    else if (m.forest[i]) friction[i] = s.friction.forest;
    else friction[i] = m.scrub[i] ? frictionScrub : s.friction.snow;
  }
  return { factor, friction };
}
