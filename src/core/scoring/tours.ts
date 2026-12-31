// A spot's modelled split loops in the touring scores (#340, ADR 0024): what splitboard and dog share. Only a day
// with loops is touched; without them nothing changes and no line is added (missing is neutral). No I/O.

import type { SplitLoop } from '../tours-builds.ts';
import { add, depthState, type Tally } from './parts.ts';
import type { ScoringSettings, ToursScoring } from './settings.ts';
import type { SpotDay } from './types.ts';

/** The day's modelled split loops; none without a model or a summary. */
export const splitLoops = (d: SpotDay): SplitLoop[] => d.tours?.split ?? [];

/**
 * The snow at height `m`, cm: a straight line between the base (`d.base`) and the top (`d.depth`, at `spot.topM`),
 * held at the two ends. Without a base below a known top: the top's depth everywhere. Approximate, as the base is.
 */
export function snowAtM(d: SpotDay, m: number): number {
  const top = d.depth.cm;
  const topM = d.spot.topM;
  const base = d.base;
  if (!base || topM === undefined || base.heightM >= topM) return top;
  const share = Math.max(0, Math.min(1, (m - base.heightM) / (topM - base.heightM)));
  return base.depthCm + share * (top - base.depthCm);
}

/**
 * Whether the loops start and top out in snow (#340), for both touring modes. Only when the top itself has enough
 * (the ground rule passes): a loop is rideable when the snow at its top reaches the ground's minimum; none is, and
 * `thinTopPenalty` goes; else the rideable loop with the most snow at its start, under the minimum there, costs
 * `thinStartPenalty`: the board is carried up to the snow.
 */
export function toursSnowRule(t: Tally, d: SpotDay, s: ScoringSettings, c: ToursScoring): void {
  const loops = splitLoops(d);
  if (loops.length === 0 || depthState(d.depth.cm, d.spot.ground, s) === 'out') return;
  const min = s.ground.minDepthCm[d.spot.ground];
  const rideable = loops.filter((l) => snowAtM(d, l.topM) >= min);
  if (rideable.length === 0) {
    const highest = Math.max(...loops.map((l) => l.topM));
    add(t, -c.thinTopPenalty, `the modelled loops top out at ${Math.round(highest)} m with ${Math.round(snowAtM(d, highest))} cm`);
    return;
  }
  const best = rideable.reduce((a, b) => (snowAtM(d, b.startM) > snowAtM(d, a.startM) ? b : a));
  const atStart = snowAtM(d, best.startM);
  if (atStart < min) add(t, -c.thinStartPenalty, `${Math.round(atStart)} cm at the modelled loops’ start, ${Math.round(best.startM)} m: carry the board higher`);
}
