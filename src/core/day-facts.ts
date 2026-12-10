// Each day's weather as numbers (#176), for the phone page's icons: what scoring already works out per
// spot and day, carried once per spot and day in the run, so a picture never has to be guessed from the
// words of a reason. Shared for everyone, nothing personal. Plain TypeScript, no I/O.

import type { SpotDay } from './scoring/index.ts';
import type { Quality, Surface } from './snowpack/types.ts';
import type { Exposure } from './spots.ts';

/** The snow on one side at 08:00 (#68): sides differ, the weather doesn't. */
export interface SnowFacts {
  /** New snow in the 24 h to 08:00, cm as it fell, and how light the fresh snow is. */
  freshCm: number;
  quality: Quality | null;
  /** The snowpack's own word for the surface. */
  surface: Surface;
  /** A crust near the top: what you ride on. */
  crust: boolean;
  /** New snow loading that crust: poor bonding, an avalanche warning sign, kept apart from `crust` (#177 review). */
  newSnowOnCrust: boolean;
  rainOnSnow: boolean;
  windPacked: boolean;
}

/** One spot's day: the daytime window's weather, its sunniest stretch, what falls, and the snow per side. */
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
  /** What falls in the daytime window: snow cm as it falls, rain mm (`daytimePrecip`). */
  snowingCm: number | null;
  rainMm: number | null;
  /**
   * The snow on each side the spot is ridden on; a score names its side (`Score.side`). A score without a
   * side (a run from before #68) reads the `flat` key, where a day without a side keeps its snow.
   */
  snow: Partial<Record<Exposure, SnowFacts>>;
  /**
   * The snow at the spot's base (#231, ADR 0016), approximate: its height, m; our snowpack there at 08:00, cm;
   * how far down the day's new snow falls, m. Absent: no base below the top, or a run from before it.
   */
  base?: BaseFacts;
}

/** The base's snow (#231): `SpotDay.base`, as the run carries it. */
export type BaseFacts = NonNullable<SpotDay['base']>;

/**
 * The base in words, the same in the menu bar and the report (#231): "~ base 12 cm (690 m) · snow from ~950 m",
 * the snow line only on a day with new snow. Approximate, so it says so.
 */
export const baseWords = (b: BaseFacts) => `~ base ${b.depthCm} cm (${b.heightM} m)${b.snowFromM !== undefined ? ` · snow from ~${b.snowFromM} m` : ''}`;

/** spot id → local date → that day's facts. */
export type DayFactsTable = Record<string, Record<string, DayFacts>>;

const one = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const whole = (n: number | null) => (n === null ? null : Math.round(n));

/** The snow of one SpotDay's side. */
export function snowOf(d: SpotDay): SnowFacts {
  const p = d.snowpack;
  return {
    freshCm: Math.round(p.newSnow24hCm),
    quality: p.newSnowQuality,
    surface: p.surface,
    crust: p.flags.crust,
    newSnowOnCrust: p.flags.newSnowOnCrust,
    rainOnSnow: p.flags.rainOnSnow,
    windPacked: p.flags.windPacked,
  };
}

/** A SpotDay's side; one without (a test's, or a run before #68) is the open slope. */
const sideOf = (d: SpotDay): Exposure => d.side?.exposure ?? 'flat';

/** The day's weather from one SpotDay, rounded for the run, with that SpotDay's side's snow. */
export function factsOf(d: SpotDay): DayFacts {
  return {
    cloudPct: whole(d.daytime.cloudMeanPct),
    sunFrom: d.dogWindow?.fromHour ?? null,
    sunTo: d.dogWindow?.toHour ?? null,
    windKmh: whole(d.daytime.windMaxKmh),
    gustKmh: whole(d.daytime.gustMaxKmh),
    tempMinC: one(d.daytime.tempMinC),
    tempMaxC: one(d.daytime.tempMaxC),
    snowingCm: d.precip?.snowCm ?? null,
    rainMm: d.precip?.rainMm ?? null,
    snow: { [sideOf(d)]: snowOf(d) },
    ...(d.base && { base: d.base }),
  };
}

/** Every spot's facts per day: the weather once (the same on every side), the snow of each side. */
export function dayFacts(days: SpotDay[]): DayFactsTable {
  const out: DayFactsTable = {};
  for (const d of days) {
    const byDate = (out[d.spot.id] ??= {});
    const held = byDate[d.date];
    if (held) held.snow[sideOf(d)] = snowOf(d);
    else byDate[d.date] = factsOf(d);
  }
  return out;
}

/** Only the spots named, for one user's view: the run keeps every spot, a view needs its picks' only. */
export function factsFor(table: DayFactsTable | undefined, spotIds: Iterable<string>): DayFactsTable {
  const out: DayFactsTable = {};
  if (!table) return out;
  for (const id of spotIds) if (table[id]) out[id] = table[id];
  return out;
}
