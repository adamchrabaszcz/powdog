// Piste (#106): lift-served, on the groomed runs, for the days without powder: sun, light wind, a
// temperature that keeps the snow firm but not icy, a frozen night before a sunny day, a little fresh
// snow, no ice, fewer people.

import { type DayLiftStatus, OPEN_WORDS, carriedNote, liftsRunning } from '../lift-status.ts';
import { aboveCloudsNote, add, avalancheNote, exclude, fraction, hhmm, note, outOrNote, sunniness, type Tally, tally } from './parts.ts';
import type { ScoringSettings } from './settings.ts';
import type { SpotDay } from './types.ts';

/** 0–1: full in the sweet spot, nothing at either end (hard and icy, or slush). */
function temperature(min: number, max: number, c: ScoringSettings['piste']): number {
  const cold = fraction(min - c.coldZeroC, c.coldFullC - c.coldZeroC);
  const warm = fraction(c.warmZeroC - max, c.warmZeroC - c.warmFullC);
  return Math.min(cold, warm);
}

/** Worded on the rounded temperatures it shows, so "-8 to -3 °C" never reads as too cold. */
function temperatureReason(min: number, max: number, c: ScoringSettings['piste']): string {
  const [lo, hi] = [Math.round(min), Math.round(max)];
  const range = lo === hi ? `${lo} °C` : `${lo} to ${hi} °C`;
  if (hi > c.warmFullC) return `${range}: soft, slushy later`;
  if (lo < c.coldFullC) return `${range}: cold, hard pistes`;
  return `${range}: firm, grippy snow`;
}

export function scorePiste(d: SpotDay, s: ScoringSettings): Tally {
  const c = s.piste;
  const t = tally();
  note(t, avalancheNote(d.avalancheLevel, d.avalancheNotOutYet, d.avalancheNoLevel));
  if (!d.spot.lifts) exclude(t, 'no lifts here', { fact: true });

  // Sun and light on the day's sunniest stretch, as for the dog (#42), from its share of sun (#264); the rest over
  // the whole daytime.
  const w = d.dogWindow;
  const sunPct = w ? w.sunMeanPct : d.daytime.sunMeanPct;
  const when = w ? ` ${hhmm(w.fromHour)}–${hhmm(w.toHour)}` : '';
  add(t, c.weights.sun * sunniness(sunPct), sunPct === null ? 'no sun data' : `${Math.round(sunPct)}% sun${when}`);
  add(t, c.weights.visibility * sunniness(sunPct), sunPct === null ? 'no sun data' : sunPct >= s.sky.someCloudFromSunPct ? 'good visibility' : 'overcast, flat light');
  aboveCloudsNote(t, d, s);

  const wind = d.daytime.windMaxKmh;
  add(t, c.weights.calm * (1 - fraction(wind ?? c.calmUntilKmh, c.calmUntilKmh)), wind === null ? 'no wind data' : `wind ${Math.round(wind)} km/h`);
  const gust = d.daytime.gustMaxKmh;
  if (gust !== null && gust > c.gustCloseKmh) add(t, -c.gustPenalty, `gusts ${Math.round(gust)} km/h: lifts may close`);

  const { tempMinC: min, tempMaxC: max } = d.daytime;
  if (min === null || max === null) add(t, 0, 'no temperature data');
  else add(t, c.weights.temperature * temperature(min, max, c), temperatureReason(min, max, c));

  // Frost then sun (#138): this side refroze overnight (its snowpack at 08:00, #68) and a sunny day warms
  // it enough to soften: firm corduroy early, best by mid-morning. A side the sun already softened is wet,
  // not crust, so it gets nothing; ranking keeps the spot's best side and names it. Full at 100% sun, nothing at
  // or below `frostSunMinSunPct` (#264), so a little less sun never makes the bonus jump.
  const sun = sunPct === null ? 0 : fraction(sunPct - c.frostSunMinSunPct, 100 - c.frostSunMinSunPct);
  if (d.snowpack.surface === 'crust' && sun > 0 && max !== null && max >= c.softenFromC) {
    add(t, c.weights.frostThenSun * sun, 'frozen overnight, softening in the sun: firm early, best mid-morning');
  }

  const fresh = d.snowpack.newSnow24hCm;
  if (fresh >= c.freshFromCm && fresh <= c.freshUntilCm) add(t, c.weights.freshSnow, `${fresh} cm new on the groomed runs`);
  if (d.snowpack.flags.rainOnSnow && min !== null && min < 0) add(t, -c.icePenalty, 'rain on the snow, then frost: icy pistes');
  if (d.weekday >= 1 && d.weekday <= 5) add(t, c.weights.weekday, 'a weekday: fewer people on the pistes');

  // Size with diminishing returns: 10 km more counts a lot at a small hill, little at a big one. What's open
  // that day (#252) when its status says; without one, the resort's whole size, and a reminder to check.
  const size = d.liftStatus ? openSize(d, d.liftStatus, s) : null;
  if (size) add(t, c.weights.size * Math.sqrt(fraction(size.km, c.sizeFullKm)), size.reason);
  else {
    const { pisteKm: km, liftCount: lifts } = d.spot;
    if (km === undefined) add(t, 0, 'resort size unknown');
    else add(t, c.weights.size * Math.sqrt(fraction(km, c.sizeFullKm)), `${km} km of pistes${lifts === undefined ? '' : `, ${lifts} lifts`}`);
  }
  if (d.liftStatus) openRule(t, d.liftStatus, s);
  // Resorts make and groom their own snow: our natural-snow depth can't say what's open.
  else add(t, 0, 'check which pistes and lifts are open');
  return t;
}

/**
 * A closed resort, or one with no lift running, is out that day (#252); not a fact, so it can show as a near miss.
 * Carried, only a closed resort stays out; no lift running at an open one is a note (`outOrNote`).
 */
function openRule(t: Tally, open: DayLiftStatus, s: ScoringSettings): void {
  const carried = carriedNote(open, s);
  if (open.status.status === 'closed') exclude(t, `${OPEN_WORDS.closed}${carried}`);
  else if (!liftsRunning(open.status)) outOrNote(t, open)(`${OPEN_WORDS.noLifts}${carried}`);
}

/**
 * The pistes open that day, km (#252): LiftRadar's open km; else the share of routes open of the resort's km;
 * null when neither is known, so the size stays the resort's. "2.1 of 12 km open, 4 of 9 lifts".
 */
function openSize(d: SpotDay, open: DayLiftStatus, s: ScoringSettings): { km: number; reason: string } | null {
  const { lifts, routes } = open.status;
  const total = routes.totalKm ?? d.spot.pisteKm;
  const of = total === undefined || total === null ? '' : ` of ${total}`;
  const tail = `, ${lifts.open} of ${lifts.total} lifts${carriedNote(open, s)}`;
  if (routes.openKm !== null) return { km: routes.openKm, reason: `${routes.openKm}${of} km open${tail}` };
  if (routes.total > 0 && d.spot.pisteKm !== undefined) {
    const km = Math.round((routes.open / routes.total) * d.spot.pisteKm * 10) / 10;
    return { km, reason: `~${km} of ${d.spot.pisteKm} km open (${routes.open} of ${routes.total} routes)${tail}` };
  }
  return null;
}
