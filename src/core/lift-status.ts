// What's open at a resort (#252, ADR 0018): LiftRadar's index, a resort's file and its details read into a lean
// status per spot, which lifts reach the top, whether a top lift runs above routes still closed, and on which
// days the status applies. Plain TypeScript, no I/O: the collector fetches, this reads.

import { dayLabel, localDate } from './labels.ts';
import { DEFAULT_SCORING, type ScoringSettings } from './scoring/settings.ts';
import type { Spot } from './spots.ts';

/** LiftRadar's site, linked wherever its status is shown (CC BY 4.0: the credit names it). */
export const LIFTRADAR_URL = 'https://liftradar.eu';
/** The credit its terms ask for. */
export const LIFTRADAR_CREDIT = 'LiftRadar (liftradar.eu)';
/** Every resort's status, counts and km in one file. */
export const liftradarIndexUrl = () => `${LIFTRADAR_URL}/json/index.json`;
/** A resort's own file, "<country>/<id>": when its values are from (`status_from`) and its report time. */
export const liftradarResortUrl = (ref: string) => `${LIFTRADAR_URL}/json/${ref}.json`;
/** A resort's lifts and routes by name, with their heights. */
export const liftradarDetailsUrl = (ref: string) => `${LIFTRADAR_URL}/json/${ref}.details.json`;
/** A resort's page for people: its lifts and slopes with their status (#407). */
export const liftradarPageUrl = (ref: string) => `${LIFTRADAR_URL}/resort/${ref}`;
/** LiftRadar's map at a resort, as its page links it (#407). */
export const liftradarMapUrl = (ref: string) => `${LIFTRADAR_URL}/map?r=${ref}`;

export const ROUTE_DIFFICULTIES = ['easy', 'intermediate', 'difficult', 'other'] as const;
export type RouteDifficulty = (typeof ROUTE_DIFFICULTIES)[number];
/** A resort's status in the index; `no_report` is treated as no status at all. */
export const RESORT_STATES = ['open', 'closed', 'no_report'] as const;
export type ResortState = (typeof RESORT_STATES)[number];

/** A lift as the run carries it: whether it runs, and whether it's one of the top lifts. */
export interface LiftEntry {
  name: string;
  open: boolean;
  top: boolean;
}

/**
 * A route (a piste) as the run carries it: `high` when its top is in the high terrain, within
 * `openStatus.topLiftWithinM` of the highest lift's top; absent when the route or the lifts have no height.
 */
export interface RouteEntry {
  name: string;
  open: boolean;
  difficulty: RouteDifficulty;
  high?: boolean;
}

/** A resort's open status as the run carries it (#252). */
export interface LiftStatus {
  /** When these values held, ISO UTC: from an older read when LiftRadar's latest failed, else the report time, else when it fetched. */
  at: string;
  /** The resort's own report time, ISO UTC; null when it gives none. */
  reportAt: string | null;
  status: 'open' | 'closed';
  /**
   * The sources LiftRadar's terms ask to credit with a link (its `attribution_required` true or not given): the resort's
   * own site, Intermaps, OpenStreetMap. Optional: a run before it has none.
   */
  credits?: string[];
  lifts: { open: number; total: number; list: LiftEntry[] };
  /** Routes open and in all, and their km where LiftRadar gives them. */
  routes: { open: number; total: number; openKm: number | null; totalKm: number | null; list: RouteEntry[] };
}

/** Spot id → its resort's status, in the run's optional `liftStatus`. */
export type LiftStatusTable = Record<string, LiftStatus>;

/** The status that applies on a day (`statusOn`): on its own date as current, on the next ones `carried`. */
export interface DayLiftStatus {
  status: LiftStatus;
  carried: boolean;
}

/** A resort's line in the index. */
export interface IndexEntry {
  status: ResortState;
  lifts: { open: number; total: number } | null;
  routes: { open: number; total: number; openKm: number | null; totalKm: number | null } | null;
  /** The sources to credit, by URL (`creditsOf`). */
  credits: string[];
}

/**
 * The sources a resort's line asks to credit (#252 review, LiftRadar's licence): every URL in its `source_details`
 * whose `attribution_required` is true or not given; one marked false needs none. In order, each once.
 */
export function creditsOf(sourceDetails: unknown): string[] {
  if (!isObject(sourceDetails)) return [];
  const urls = [sourceDetails.conditions, sourceDetails.resort_info]
    .flatMap((xs) => (Array.isArray(xs) ? xs : []))
    // Only web links: the page links them, so never a javascript: or data: one from the feed.
    .filter((x): x is Record<string, unknown> => isObject(x) && typeof x.url === 'string' && /^https?:\/\//.test(x.url) && x.attribution_required !== false)
    .map((x) => x.url as string);
  return [...new Set(urls)];
}

/** A credit's link text: its host without "www." ("intermaps.com"), or the URL as it is when it isn't one. */
export const creditHost = (url: string) => /^https?:\/\/(?:www\.)?([^/?#:]+)/.exec(url)?.[1] ?? url;

/** A resort's lift or route as its details file gives it: the top's height from the map, m, or null. */
export interface DetailLift {
  name: string;
  open: boolean;
  topM: number | null;
}
export interface DetailRoute extends DetailLift {
  difficulty: RouteDifficulty;
}

/** A resort's details file read. */
export interface Details {
  fetchedAt: string;
  updatedAt: string | null;
  lifts: DetailLift[];
  routes: DetailRoute[];
}

/** A resort's own file read: `statusFrom` set when LiftRadar's latest read failed and the values are from then. */
export interface ResortFile {
  statusFrom: string | null;
  liftsUpdatedAt: string | null;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isTime = (v: unknown): v is string => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const iso = (at: string) => new Date(at).toISOString();
const timeOrNull = (v: unknown) => (isTime(v) ? iso(v) : null);
const heightOf = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const countOf = (v: unknown) => (isObject(v) && isCount(v.open) && isCount(v.total) ? { open: v.open, total: v.total } : null);

/** LiftRadar's index: "<country>/<id>" → its status and counts. null when the answer isn't the index. */
export function parseIndex(json: unknown): Record<string, IndexEntry> | null {
  if (!isObject(json) || !Array.isArray(json.resorts)) return null;
  const out: Record<string, IndexEntry> = {};
  for (const r of json.resorts as unknown[]) {
    if (!isObject(r) || typeof r.id !== 'string' || typeof r.country !== 'string' || !(RESORT_STATES as readonly unknown[]).includes(r.status)) continue;
    const slopes = countOf(r.slopes);
    const km = (v: unknown) => (isCount(v) ? v : null);
    out[`${r.country}/${r.id}`] = {
      status: r.status as ResortState,
      lifts: countOf(r.lifts),
      routes: slopes && isObject(r.slopes) ? { ...slopes, openKm: km(r.slopes.open_km), totalKm: km(r.slopes.total_km) } : null,
      credits: creditsOf(r.source_details),
    };
  }
  return out;
}

/** A resort's details file: each lift and route by name, open or not, its top's height. null when it isn't one. */
export function parseDetails(json: unknown): Details | null {
  if (!isObject(json) || !isTime(json.fetched_at)) return null;
  const items = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => isObject(x) && typeof x.name === 'string') : []);
  return {
    fetchedAt: iso(json.fetched_at),
    updatedAt: timeOrNull(json.updated_at),
    lifts: items(json.lifts).map((l) => ({ name: l.name as string, open: l.status === 'open', topM: heightOf(l.map_top_m) })),
    routes: items(json.slopes).map((r) => ({
      name: r.name as string,
      open: r.status === 'open',
      topM: heightOf(r.map_top_m),
      difficulty: (ROUTE_DIFFICULTIES as readonly unknown[]).includes(r.difficulty) ? (r.difficulty as RouteDifficulty) : 'other',
    })),
  };
}

/** A resort's own file: `status_from` and `lifts_updated_at`. null when it isn't one. */
export function parseResort(json: unknown): ResortFile | null {
  if (!isObject(json) || typeof json.id !== 'string') return null;
  return { statusFrom: timeOrNull(json.status_from), liftsUpdatedAt: timeOrNull(json.lifts_updated_at) };
}

/** The highest lift top a resort's map gives, m; null when no lift has a height. */
const highestTopM = (lifts: DetailLift[]) => lifts.reduce<number | null>((max, l) => (l.topM !== null && (max === null || l.topM > max) ? l.topM : max), null);

/**
 * The top lifts' names (#252): the spot's `topLifts` when it names them (LiftRadar's names exactly), else the lifts
 * whose top is within `openStatus.topLiftWithinM` of the highest lift's. Empty when neither is known: no heights
 * and no names, so no top lift is known.
 */
export function topLiftNames(lifts: DetailLift[], topLifts: string[] | undefined, s: ScoringSettings = DEFAULT_SCORING): Set<string> {
  if (topLifts) return new Set(topLifts);
  const highest = highestTopM(lifts);
  if (highest === null) return new Set();
  return new Set(lifts.filter((l) => l.topM !== null && l.topM >= highest - s.openStatus.topLiftWithinM).map((l) => l.name));
}

/**
 * A resort's status from the three files (#252): the index's status, counts and km, the details' lifts and routes
 * by name, the resort file's `status_from` and report time. The time it held: `status_from` (LiftRadar's latest
 * read failed, the values are from then), else the resort's report time, else when LiftRadar fetched it. null
 * for a resort with no report: as if it had no status.
 */
export function liftStatus(entry: IndexEntry, details: Details, resort: ResortFile, topLifts?: string[], s: ScoringSettings = DEFAULT_SCORING): LiftStatus | null {
  if (entry.status === 'no_report') return null;
  const top = topLiftNames(details.lifts, topLifts, s);
  const highest = highestTopM(details.lifts);
  const high = (topM: number | null) => (topM === null || highest === null ? {} : { high: topM >= highest - s.openStatus.topLiftWithinM });
  const counted = <T extends { open: boolean }>(xs: T[]) => ({ open: xs.filter((x) => x.open).length, total: xs.length });
  const reportAt = details.updatedAt ?? resort.liftsUpdatedAt;
  return {
    at: resort.statusFrom ?? reportAt ?? details.fetchedAt,
    reportAt,
    status: entry.status,
    ...(entry.credits.length > 0 && { credits: entry.credits }),
    lifts: { ...(entry.lifts ?? counted(details.lifts)), list: details.lifts.map((l) => ({ name: l.name, open: l.open, top: top.has(l.name) })) },
    routes: {
      ...(entry.routes ?? { ...counted(details.routes), openKm: null, totalKm: null }),
      list: details.routes.map((r) => ({ name: r.name, open: r.open, difficulty: r.difficulty, ...high(r.topM) })),
    },
  };
}

/** The local date a status is for, in the daytime's time zone. */
export const statusDate = (status: Pick<LiftStatus, 'at'>, s: ScoringSettings = DEFAULT_SCORING) => localDate(Date.parse(status.at), s.daytime.timeZone);

/**
 * The statuses a run at `now` (ms) may use (#252): those at most `openStatus.maxAgeHours` old and not from the
 * future. The others are left out, never shown as current, each with a problem line.
 */
export function currentStatuses(table: LiftStatusTable | undefined, now: number, names: Record<string, string>, s: ScoringSettings = DEFAULT_SCORING): { table: LiftStatusTable; problems: string[] } {
  const out: LiftStatusTable = {};
  const problems: string[] = [];
  for (const [id, status] of Object.entries(table ?? {})) {
    const t = Date.parse(status.at);
    if (t <= now && now - t <= s.openStatus.maxAgeHours * 3_600_000) out[id] = status;
    else problems.push(`LiftRadar ${names[id] ?? id}: status of ${dayLabel(statusDate(status, s))}, over ${s.openStatus.maxAgeHours} h old or ahead of the run: left out`);
  }
  return { table: out, problems };
}

/**
 * The status that applies on `date` (#252): on its own date as current; on the next `openStatus.carryDays` dates
 * carried, so it's marked as of its day; before its date or later, none.
 */
export function statusOn(status: LiftStatus | undefined, date: string, s: ScoringSettings = DEFAULT_SCORING): DayLiftStatus | null {
  if (!status) return null;
  const days = Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${statusDate(status, s)}T12:00:00Z`)) / 86_400_000);
  if (days < 0 || days > s.openStatus.carryDays) return null;
  return { status, carried: days > 0 };
}

/** "status of Sun 14 Dec": how a carried status is marked wherever it's shown. */
export const statusOfWords = (status: Pick<LiftStatus, 'at'>, s: ScoringSettings = DEFAULT_SCORING) => `status of ${dayLabel(statusDate(status, s))}`;

/** What a reason adds for a carried status: " (status of Sun 14 Dec)"; nothing for a current one. */
export const carriedNote = (d: DayLiftStatus, s: ScoringSettings = DEFAULT_SCORING) => (d.carried ? ` (${statusOfWords(d.status, s)})` : '');

/** Whether any top lift is known: by the spot's names, or by the lifts' heights. */
export const topKnown = (status: LiftStatus) => status.lifts.list.some((l) => l.top);

/** Whether a top lift runs at an open resort. */
export const topLiftRunning = (status: LiftStatus) => status.status === 'open' && status.lifts.list.some((l) => l.top && l.open);

/** Whether any lift runs at an open resort. */
export const liftsRunning = (status: LiftStatus) => status.status === 'open' && status.lifts.open > 0;

/**
 * Untracked (#252): a top lift runs above a route still closed in the high terrain (its top within
 * `openStatus.topLiftWithinM` of the highest lift's), or, for a route with no height, a closed one that isn't easy.
 */
export const untracked = (status: LiftStatus) =>
  topLiftRunning(status) && status.routes.list.some((r) => !r.open && (r.high ?? r.difficulty !== 'easy'));

/** The reasons scoring gives from a status, worded once, so a surface can find them. */
export const OPEN_WORDS = {
  noTopLift: 'no lift to the top running',
  noLifts: 'no lifts running',
  closed: 'resort closed',
  untracked: 'routes still closed under a running top lift: untracked',
} as const;

/** Whether a reason is the untracked bonus's, carried or not, so the phone draws its mark. */
export const isUntrackedReason = (reason: string) => reason.startsWith(OPEN_WORDS.untracked);

/** "Lifts 4/9 · routes 3/17": the counts as the opened card heads them. */
export const countsWords = (status: LiftStatus) => `Lifts ${status.lifts.open}/${status.lifts.total} · routes ${status.routes.open}/${status.routes.total}`;

const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: DEFAULT_SCORING.daytime.timeZone });
/** "LiftRadar 08:12", the resort's own report time in Warsaw, or "LiftRadar, no report time". */
export const reportWords = (status: Pick<LiftStatus, 'reportAt'>) => (status.reportAt ? `LiftRadar ${CLOCK.format(new Date(status.reportAt))}` : 'LiftRadar, no report time');

/** Only the spots named, for one user's view, as `notesFor`. */
export function statusesFor(table: LiftStatusTable | undefined, spotIds: Iterable<string>): LiftStatusTable {
  const out: LiftStatusTable = {};
  for (const id of spotIds) if (table?.[id]) out[id] = table[id];
  return out;
}

/**
 * A spot's status in one line, for the collector's log: "Czarna Góra: open · Lifts 4/9 · routes 3/17 · 2.1 of 12 km ·
 * top: Luxtorpeda open, Proca closed · untracked · LiftRadar 08:12, Sun 14 Dec".
 */
export function statusLine(name: string, status: LiftStatus, s: ScoringSettings = DEFAULT_SCORING): string {
  const km = status.routes.openKm === null ? [] : [`${status.routes.openKm}${status.routes.totalKm === null ? '' : ` of ${status.routes.totalKm}`} km`];
  const tops = status.lifts.list.filter((l) => l.top);
  const top = tops.length ? `top: ${tops.map((l) => `${l.name} ${l.open ? 'open' : 'closed'}`).join(', ')}` : 'no top lifts known';
  return [`${name}: ${status.status}`, countsWords(status), ...km, top, ...(untracked(status) ? ['untracked'] : []), `${reportWords(status)}, ${dayLabel(statusDate(status, s))}`].join(' · ');
}

/** The spots of a catalogue with a LiftRadar resort, and its file ("<country>/<id>"). */
export const mappedSpots = (spots: Spot[]) => spots.flatMap((spot) => (spot.liftradar ? [{ spot, ref: spot.liftradar }] : []));
