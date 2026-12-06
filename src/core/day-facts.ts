// Each day's weather as numbers (#176), for the phone page's icons: what scoring already works out per
// spot and day, carried once per spot and day in the run, so a picture never has to be guessed from the
// words of a reason. Shared for everyone, nothing personal. Plain TypeScript, no I/O.

import type { SpotDay } from './scoring/index.ts';
import type { Quality } from './snowpack/types.ts';

/** One spot's day: the daytime window's weather, its sunniest stretch, and the snow at 08:00. */
export interface DayFacts {
  /** The daytime window's mean cloud, %. */
  cloudPct: number | null;
  /** The sunniest stretch of the day (`dog.windowHours` long), local hours; null without cloud data. */
  sunFrom: number | null;
  sunTo: number | null;
  /** The daytime window's strongest wind and gust, km/h. */
  windKmh: number | null;
  gustKmh: number | null;
  /** The daytime window's coldest and warmest hour, °C. */
  tempMinC: number | null;
  tempMaxC: number | null;
  /** New snow in the 24 h to 08:00, cm as it fell, and how light the fresh snow is. */
  freshCm: number;
  quality: Quality | null;
  /** The surface at 08:00: a crust near the top, rain on the snow, wind-packed new snow. */
  crust: boolean;
  rainOnSnow: boolean;
  windPacked: boolean;
  /** What falls in the daytime window: snow cm as it falls, rain mm (`daytimePrecip`). */
  snowingCm: number | null;
  rainMm: number | null;
}

/** spot id → local date → that day's facts. */
export type DayFactsTable = Record<string, Record<string, DayFacts>>;

const one = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const whole = (n: number | null) => (n === null ? null : Math.round(n));

/**
 * The facts of one SpotDay, rounded for the run. A spot ridden on more than one side has a SpotDay per
 * side (#68); the weather is the same on each, and the snow comes from the first side the catalogue lists.
 */
export function factsOf(d: SpotDay): DayFacts {
  const p = d.snowpack;
  return {
    cloudPct: whole(d.daytime.cloudMeanPct),
    sunFrom: d.dogWindow?.fromHour ?? null,
    sunTo: d.dogWindow?.toHour ?? null,
    windKmh: whole(d.daytime.windMaxKmh),
    gustKmh: whole(d.daytime.gustMaxKmh),
    tempMinC: one(d.daytime.tempMinC),
    tempMaxC: one(d.daytime.tempMaxC),
    freshCm: Math.round(p.newSnow24hCm),
    quality: p.newSnowQuality,
    crust: p.flags.crust || p.flags.newSnowOnCrust,
    rainOnSnow: p.flags.rainOnSnow,
    windPacked: p.flags.windPacked,
    snowingCm: d.precip?.snowCm ?? null,
    rainMm: d.precip?.rainMm ?? null,
  };
}

/** Every spot's facts per day, the first SpotDay of each spot and date. */
export function dayFacts(days: SpotDay[]): DayFactsTable {
  const out: DayFactsTable = {};
  for (const d of days) (out[d.spot.id] ??= {})[d.date] ??= factsOf(d);
  return out;
}

/** Only the spots named, for one user's view: the run keeps every spot, a view needs its picks' only. */
export function factsFor(table: DayFactsTable | undefined, spotIds: Iterable<string>): DayFactsTable {
  const out: DayFactsTable = {};
  if (!table) return out;
  for (const id of spotIds) if (table[id]) out[id] = table[id];
  return out;
}
