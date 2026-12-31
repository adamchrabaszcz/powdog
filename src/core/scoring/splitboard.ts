// Splitboard touring (rule 6): deep light snow, sun, little ridge wind, a sound snowpack;
// avalanche danger weighs heavily.

import { aboveCloudsNote, add, avalancheNote, baseReason, exclude, fraction, groundRule, hhmm, knownLevel, levelRule, note, sunniness, type Tally, tally } from './parts.ts';
import type { ScoringSettings } from './settings.ts';
import { splitLoops, toursSnowRule } from './tours.ts';
import type { SpotDay } from './types.ts';

export function scoreSplitboard(d: SpotDay, s: ScoringSettings): Tally {
  const c = s.splitboard;
  const t = tally();
  const p = d.snowpack;
  note(t, avalancheNote(d.avalancheLevel, d.avalancheNotOutYet, d.avalancheNoLevel));

  const level = knownLevel(d.avalancheLevel);
  if (level !== null && level >= c.avalancheExcludeFromLevel) {
    exclude(t, levelRule(level, 'not a touring day'));
  }
  groundRule(t, d, s);

  add(t, c.weights.newSnow * fraction(p.newSnow72hCm, c.newSnowFullCm), `${p.newSnow72hCm} cm new in 72 h`);
  if (p.newSnowQuality) add(t, c.weights.quality * s.quality[p.newSnowQuality], `new snow is ${p.newSnowQuality}`);
  // Sun on the day's sunniest stretch, as for the dog (#42, #264): December's short days have none at 08:00 or 16:00.
  const sun = d.dogWindow?.sunMeanPct ?? d.daytime.sunMeanPct;
  const when = d.dogWindow ? ` ${hhmm(d.dogWindow.fromHour)}–${hhmm(d.dogWindow.toHour)}` : '';
  add(t, c.weights.sun * sunniness(sun), sun === null ? 'no sun data' : `${Math.round(sun)}% sun${when}`);
  aboveCloudsNote(t, d, s);
  add(t, c.weights.base * fraction(d.depth.cm, c.baseFullCm), baseReason(d));

  const wind = d.daytime.windMaxKmh;
  if (wind === null) add(t, c.weights.calm / 2, 'no wind data');
  else if (wind >= c.windPenaltyFromKmh) add(t, -c.windPenalty, `wind ${Math.round(wind)} km/h on the ridges`);
  else add(t, c.weights.calm * (1 - fraction(wind, c.windPenaltyFromKmh)), `wind ${Math.round(wind)} km/h`);

  const surfacePenalty = c.surfacePenalty[p.surface];
  if (surfacePenalty) add(t, -surfacePenalty, `surface: ${p.surface}`);
  if (p.flags.newSnowOnCrust) add(t, -c.newSnowOnCrustPenalty, 'new snow on a crust: poor bonding, avalanche warning sign');

  if (level === null) {
    // Only a bulletin that's expected and missing costs points. Not one that isn't out yet (#206), nor one
    // out with no level (#222), nor a spot with no bulletin region at all (#213): their notes say what to do.
    if (d.avalancheLevel === 'unknown' && !d.avalancheNotOutYet && !d.avalancheNoLevel) add(t, -c.noBulletinPenalty, 'bulletin not loaded: scored lower');
  } else if (level >= c.avalanchePenaltyLevel) add(t, -c.avalanchePenalty, levelRule(level, 'choose low-angle terrain'));
  toursParts(t, d, s, level);
  return t;
}

/**
 * The spot's modelled split loops (#340): only stricter on avalanche danger, never softer, so the level's penalty,
 * rule and note above stay as they are; on a spot with sides to choose, a loop down the day's side adds a little;
 * then the snow at their ends.
 */
function toursParts(t: Tally, d: SpotDay, s: ScoringSettings, level: number | null): void {
  const loops = splitLoops(d);
  if (loops.length === 0) return;
  const c = s.splitboard.tours;
  if (level !== null && level >= s.splitboard.avalanchePenaltyLevel && loops.every((l) => l.steepestDeg >= c.steepDeg)) {
    add(t, -c.allSteepPenalty, `every modelled loop here reaches ${c.steepDeg}°`);
  }
  // Only where it tells sides apart: on a one-sided spot or open slopes every built spot would get it, a spot
  // without a build ranking lower on the same snow (coverage, not conditions).
  const side = d.side?.exposure;
  if (side !== undefined && side !== 'flat' && (d.spot.sides ?? 1) > 1 && loops.some((l) => l.aspects.includes(side))) {
    add(t, c.sideBonus, 'a modelled loop down this side');
  }
  toursSnowRule(t, d, s, c);
}
