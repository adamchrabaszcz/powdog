// Splitboard touring (rule 6): deep light snow, sun, little ridge wind, a sound snowpack;
// avalanche danger weighs heavily.

import { aboveCloudsNote, add, avalancheNote, baseReason, exclude, fraction, groundRule, hhmm, knownLevel, levelRule, note, sunniness, type Tally, tally } from './parts.ts';
import type { ScoringSettings } from './settings.ts';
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
  return t;
}
