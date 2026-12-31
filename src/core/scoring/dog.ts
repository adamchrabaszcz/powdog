// Splitboard with the dog (rule 7): hard rules first (dog allowed, low avalanche danger, sun,
// little wind, not too cold, snow the dog can move in), then the best of what's left:
// sunny, calm, a base, and two or three days after a storm. Missing data never passes a rule.

import { aboveCloudsNote, add, avalancheNote, baseReason, exclude, fraction, groundRule, hhmm, knownLevel, levelRule, note, sunniness, type Tally, tally } from './parts.ts';
import type { ScoringSettings } from './settings.ts';
import { splitLoops, toursSnowRule } from './tours.ts';
import type { SpotDay } from './types.ts';

export function scoreDog(d: SpotDay, s: ScoringSettings): Tally {
  const c = s.dog;
  const g = c.gates;
  const t = tally();
  const p = d.snowpack;
  // Sun, wind and cold on the sunniest stretch of the day, not the 08:00–16:00 average (#42).
  const w = d.dogWindow ?? d.daytime;
  const when = d.dogWindow ? ` ${hhmm(d.dogWindow.fromHour)}–${hhmm(d.dogWindow.toHour)}` : '';
  note(t, avalancheNote(d.avalancheLevel, d.avalancheNotOutYet, d.avalancheNoLevel));

  if (d.spot.dogs === 'banned') exclude(t, 'dogs are not allowed here', { fact: true });
  // The drive limit (#43) is personal: it's applied per user after the shared scores (personal.ts, #61).
  const level = knownLevel(d.avalancheLevel);
  if (level !== null && level > g.maxAvalancheLevel) exclude(t, levelRule(level, 'too high for the dog'));
  // The share of sun (#264), not total cloud: a top above a sea of cloud is a sunny day.
  if (w.sunMeanPct === null) exclude(t, 'no sun data: can’t confirm a sunny day');
  else if (w.sunMeanPct < g.minSunPct) exclude(t, `${Math.round(w.sunMeanPct)}% sun${when ? ` even at its best,${when}` : ''}: not sunny enough`);
  if (w.windMaxKmh === null) exclude(t, 'no wind data: can’t confirm a calm day');
  else if (w.windMaxKmh > g.maxWindKmh) exclude(t, `wind ${Math.round(w.windMaxKmh)} km/h: too windy for the dog`);
  if (w.tempMinC === null) exclude(t, 'no temperature data: can’t confirm it’s warm enough');
  else if (w.tempMinC < g.minTempC) exclude(t, `${Math.round(w.tempMinC)} °C: too cold for the dog`);

  // Deep snow is fine once it has settled on a base; until then the whole storm counts, not just the last 24 h.
  const settled = d.hoursSinceSnowfall !== null && d.hoursSinceSnowfall >= g.settledAfterHours && d.depth.cm >= g.minBaseCm;
  if (p.newSnow72hCm > g.maxFreshCm && !settled) exclude(t, `${p.newSnow72hCm} cm of new snow, not settled yet: too deep for the dog`);
  // Shallow snow suits the dog (rule 7); whether it's enough to ride on depends on the ground (#41).
  groundRule(t, d, s);

  add(t, c.weights.sun * sunniness(w.sunMeanPct), w.sunMeanPct === null ? 'no sun data' : `${Math.round(w.sunMeanPct)}% sun${when}`);
  aboveCloudsNote(t, d, s);
  add(t, c.weights.calm * (1 - fraction(w.windMaxKmh ?? g.maxWindKmh, g.maxWindKmh)), `wind ${Math.round(w.windMaxKmh ?? 0)} km/h`);
  add(t, c.weights.base * fraction(d.depth.cm, c.baseFullCm), baseReason(d));

  const days = d.hoursSinceSnowfall === null ? null : d.hoursSinceSnowfall / 24;
  if (days !== null && days >= c.bestDaysAfterStorm.from && days < c.bestDaysAfterStorm.until) {
    add(t, c.weights.daysAfterStorm, `${Math.floor(days)} days after the snowfall: settled and firm enough`);
  } else if (days !== null && days < c.bestDaysAfterStorm.from) {
    add(t, c.weights.daysAfterStorm * fraction(days, c.bestDaysAfterStorm.from), 'snow still settling');
  }

  // Only a bulletin that's expected and missing costs points. Not one that isn't out yet (#206), nor one out
  // with no level (#222), nor a spot with no bulletin region at all (#213): their notes say what to do.
  if (d.avalancheLevel === 'unknown' && !d.avalancheNotOutYet && !d.avalancheNoLevel) add(t, -c.noBulletinPenalty, 'bulletin not loaded: keep to gentle terrain');
  if (d.spot.dogs === 'unknown') add(t, 0, 'dog rules here unknown: check before going');
  if (d.spot.dogs === 'leash') add(t, 0, 'dog on a leash here');
  toursParts(t, d, s);
  return t;
}

/**
 * The spot's modelled split loops (#340): every one crossing a park zone that bans dogs costs points, not the day
 * (modelled, not ridden), and says nothing where the spot's own rule already bans them; else a gentle loop without
 * a ban adds a little; then the snow at their ends.
 */
function toursParts(t: Tally, d: SpotDay, s: ScoringSettings): void {
  const loops = splitLoops(d);
  if (loops.length === 0) return;
  const c = s.dog.tours;
  if (d.spot.dogs !== 'banned') {
    if (loops.every((l) => l.dogBan)) add(t, -c.banPenalty, 'every modelled loop crosses a park zone where dogs are banned');
    else if (loops.some((l) => !l.dogBan && l.steepestDeg < c.steepDeg)) add(t, c.gentleBonus, 'a gentle modelled loop');
  }
  toursSnowRule(t, d, s, c);
}
