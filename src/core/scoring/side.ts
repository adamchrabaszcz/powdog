// The side of a spot a day is scored on (#68): which way it faces, and the reason a rider reads when
// that changes the snow compared with open, flat slopes in the same weather.

import type { Snowpack, Surface } from '../snowpack/index.ts';
import type { Exposure } from '../spots.ts';

export interface Side {
  exposure: Exposure;
  /** Shown after the safety notes; null when the side changes nothing worth saying. */
  note: string | null;
}

const FACING: Record<Exposure, string> = {
  N: 'north', NE: 'north-east', E: 'east', SE: 'south-east', S: 'south', SW: 'south-west', W: 'west', NW: 'north-west', flat: 'open',
};

/** What the side's surface means, when it differs from flat slopes'. */
const SURFACE: Record<Surface, string> = {
  powder: 'powder keeps',
  'wind-packed': 'wind-packed',
  crust: 'sun crust',
  wet: 'sun-softened, wet',
  old: 'older snow',
  none: 'no snow left',
};

/**
 * The side's reason: when the sun on it gives another surface than on flat slopes, both are named
 * ("north side: powder keeps (flat slopes: crust)"); otherwise just the side when the spot has more
 * than one, so the rider knows where to go. A spot with one side and nothing different: no reason.
 */
export function sideNote(exposure: Exposure, pack: Snowpack, flat: Snowpack, sides: number): Side {
  const name = exposure === 'flat' ? 'open slopes' : `${FACING[exposure]} side`;
  if (pack.surface !== flat.surface) return { exposure, note: `${name}: ${SURFACE[pack.surface]} (flat slopes: ${flat.surface})` };
  return { exposure, note: sides > 1 ? name : null };
}
