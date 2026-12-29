// `npm run spot-verify -- <entry.json> [--regions <dir>] [--out <file>] [--sources <file>]`: a proposed spot's
// fields sourced by code (#273, ADR 0022). Fetches the EAWS bulletin, ICON-D2 at the point, LiftRadar's resort,
// one Overpass query and Open-Meteo's elevations, sets each field it can source (src/core/spot-verify.ts),
// writes the entry back (`--out`, else over the input) and its source table (`--sources`, else printed). A
// source that fails leaves its fields in `verify` with the reason; it never crashes.
//
// `npm run spot-verify -- --calibrate [--regions <dir>]`: every catalogue spot as if new, each field's agreement
// with the catalogue, and the dog rules the catalogue supports.

import { readFileSync, writeFileSync } from 'node:fs';
import catalogueJson from '../../config/spots.json' with { type: 'json' };
import dogRulesJson from '../../config/dog-rules.json' with { type: 'json' };
import modelsJson from '../../config/models.json' with { type: 'json' };
import { regionAt } from '../core/avalanche-region.ts';
import { bulletinUrl } from '../core/avalanche.ts';
import { liftradarDetailsUrl, liftradarResortUrl } from '../core/lift-status.ts';
import { DEFAULT_SPOT_VERIFY, applyFindings, entryBlock, sourceTable } from '../core/spot-verify.ts';
import { verifyAvalanche } from '../core/spot-verify/avalanche.ts';
import { baseCandidates, verifyBase } from '../core/spot-verify/base.ts';
import { TOLERANCE, agreement, weakOf } from '../core/spot-verify/calibrate.ts';
import { type DogRules, type SpotAreas, seedDogRules, verifyDogs } from '../core/spot-verify/dogs.ts';
import { elevationUrls, parseElevation } from '../core/spot-verify/elevation.ts';
import { pisteEnds, pisteExposure, terrainExposure, terrainGrid } from '../core/spot-verify/exposure.ts';
import { type Fetched, type Finding, VERIFIED_FIELDS, unsourced } from '../core/spot-verify/finding.ts';
import type { Point } from '../core/spot-verify/geo.ts';
import { verifyGround } from '../core/spot-verify/ground.ts';
import { type IconD2Finding, iconD2Coverage, iconD2Url } from '../core/spot-verify/icon-d2.ts';
import { liftFindings, liftReach } from '../core/spot-verify/lifts.ts';
import { OVERPASS_URL, type OsmData, overpassQuery, parseOverpass } from '../core/spot-verify/overpass.ts';
import { groundReach, topToCompare, verifyTop } from '../core/spot-verify/top.ts';
import type { Catalogue, Spot } from '../core/spots.ts';
import { REGIONS_DIR, readRegions, schemaErrors } from './spot-files.ts';

/** No personal data: Overpass and LiftRadar ask automated clients to say who they are. */
const USER_AGENT = 'powdog spot bot (+https://github.com/adamchrabaszcz/powdog)';
const TIMEOUT_MS = 20_000;
/**
 * Overpass's own limit is the query's 25 s. When it's busy (a timeout, 429 or 5xx; on 23 Dec 2026 half the first
 * calibration's queries were), tried again after each pause, longer each time: at most 3 tries (fair use).
 */
const OVERPASS_TIMEOUT_MS = 40_000;
const OVERPASS_RETRY_MS = [15_000, 45_000];
/** Open-Meteo's limit is per minute: one more try a minute after a 429. */
const ELEVATION_RETRY_MS = 60_000;
/** Between two spots in the calibration, so 21 queries never crowd Overpass. */
const CALIBRATE_PAUSE_MS = 15_000;

const settings = DEFAULT_SPOT_VERIFY;
const catalogue = catalogueJson as Catalogue;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** One request's JSON; a 404 is `missing`, anything else that isn't JSON a reason, never the answer's text. */
async function getJson(url: string, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<Fetched & { status?: number }> {
  try {
    const res = await fetch(url, { ...init, headers: { 'user-agent': USER_AGENT, ...init.headers }, signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 404) return { kind: 'missing' };
    if (!res.ok) {
      // The error's JSON, when it has one, for a verifier that reads it (Open-Meteo's "no data" for ICON-D2).
      const json = (await res.json().catch(() => undefined)) as unknown;
      return { kind: 'failed', reason: `HTTP ${res.status}`, status: res.status, ...(json !== undefined && { json }) };
    }
    try {
      return { kind: 'json', json: (await res.json()) as unknown };
    } catch {
      return { kind: 'failed', reason: 'not JSON' };
    }
  } catch (e) {
    return { kind: 'failed', reason: e instanceof Error && e.name === 'TimeoutError' ? 'timed out' : 'unreachable' };
  }
}

/** Overpass's answer to the query, tried again when it's busy or slow; a reason when it fails. */
async function overpass(query: string): Promise<OsmData | string> {
  const post = () => getJson(OVERPASS_URL, { method: 'POST', body: new URLSearchParams({ data: query }) }, OVERPASS_TIMEOUT_MS);
  let answer = await post();
  for (const pause of OVERPASS_RETRY_MS) {
    if (answer.kind !== 'failed' || (answer.status !== undefined && answer.status !== 429 && answer.status < 500)) break;
    await sleep(pause);
    answer = await post();
  }
  if (answer.kind !== 'json') return `OpenStreetMap (Overpass) ${answer.kind === 'failed' ? answer.reason : 'not found'}`;
  return parseOverpass(answer.json) ?? 'OpenStreetMap (Overpass) answered with something else';
}

/** Heights at the points, 100 a call, in order; a reason when any call fails. */
async function heights(points: Point[]): Promise<(number | null)[] | string> {
  const out: (number | null)[] = [];
  for (const [i, url] of elevationUrls(points).entries()) {
    const count = Math.min(100, points.length - i * 100);
    let answer = await getJson(url);
    // Each point counts as a call in Open-Meteo's per-minute limit: a big resort's piste ends can reach it.
    if (answer.kind === 'failed' && answer.status === 429) {
      await sleep(ELEVATION_RETRY_MS);
      answer = await getJson(url);
    }
    const values = answer.kind === 'json' ? parseElevation(answer.json, count) : null;
    if (!values) return `Open-Meteo's elevation API ${answer.kind === 'failed' ? answer.reason : 'gave no heights'}`;
    out.push(...values);
  }
  return out;
}

interface Context {
  regions: ReturnType<typeof readRegions>;
  regionsSource: string;
  date: string;
  rules: DogRules;
}

interface SpotResult {
  findings: Finding[];
  iconD2: IconD2Finding;
  areas: OsmData['areas'] | null;
  /** The Overpass query posted, for the ground's overpass-turbo link (#301). */
  query?: string;
}

/** Every finding for one entry, in the table's order; each source alone, so one failing leaves only its fields. */
async function verifySpot(entry: Spot, ctx: Context): Promise<SpotResult> {
  const p = { lat: entry.lat, lon: entry.lon };
  const found = 'feeds' in ctx.regions ? regionAt(p, ctx.regions.feeds, ctx.date) : undefined;
  const bulletin = found ? await getJson(bulletinUrl(found.feed, ctx.date)) : null;
  const avalanche = verifyAvalanche(found, bulletin, ctx.date, ctx.regionsSource);

  const ref = entry.lifts ? entry.liftradar : undefined;
  const resort = ref ? await getJson(liftradarResortUrl(ref)) : null;
  const details = ref ? await getJson(liftradarDetailsUrl(ref)) : null;
  const hasLiftradar = !!(ref && resort && details);

  const query = overpassQuery(p, { base: !hasLiftradar, pistes: entry.lifts }, settings);
  const osm = await overpass(query);
  const candidates = typeof osm === 'string' || hasLiftradar ? [] : baseCandidates(osm.bases, p, settings);
  const pistes = typeof osm === 'string' || !entry.lifts ? [] : osm.pistes;
  // A lift spot's only terrain point is the point itself (its top's height); a touring spot's grid starts with it.
  const grid = entry.lifts ? [p] : terrainGrid(p, settings);
  const ends = pisteEnds(pistes);
  const all = await heights([...candidates, ...ends, ...grid]);
  const slice = (from: number, n: number) => (typeof all === 'string' ? [] : all.slice(from, from + n));
  const noHeights = (field: Finding['field']) => unsourced(field, typeof all === 'string' ? all : '');

  const terrain = slice(candidates.length + ends.length, grid.length);
  const reach = entry.lifts ? (details ? liftReach(details) : { what: 'lifts' as const, m: null }) : groundReach(terrain);
  const top = verifyTop(terrain[0] ?? null, reach, settings, entry.topElevationM, typeof all === 'string' ? all : undefined);
  // The base is checked against the top this run writes, not the model's.
  const topM = topToCompare(terrain[0] ?? null, entry.topElevationM);
  const lifts = hasLiftradar ? liftFindings(ref!, resort!, details!, topM) : null;

  const pick = (field: Finding['field']) => lifts?.find((f) => f.field === field);
  const base = pick('baseElevationM') ?? (typeof osm === 'string' ? unsourced('baseElevationM', osm) : typeof all === 'string' ? noHeights('baseElevationM') : verifyBase(candidates, slice(0, candidates.length), p, topM, settings));
  const size = entry.lifts ? [pick('pisteKm') ?? unsourced('pisteKm', 'no LiftRadar resort'), pick('liftCount') ?? unsourced('liftCount', 'no LiftRadar resort')] : [];
  const exposure = entry.lifts
    ? typeof osm === 'string'
      ? unsourced('exposure', osm)
      : typeof all === 'string'
        ? noHeights('exposure')
        : pisteExposure(pistes, slice(candidates.length, ends.length), settings)
    : typeof all === 'string'
      ? noHeights('exposure')
      : terrainExposure(terrain, settings);
  const ground = typeof osm === 'string' ? unsourced('ground', osm) : verifyGround(osm.cover, p, settings);
  const dogs = typeof osm === 'string' ? unsourced('dogs', osm) : verifyDogs(osm.areas, ctx.rules);

  const iconD2 = iconD2Coverage(await getJson(iconD2Url(p)), p);
  return { findings: [top, avalanche, base, ...size, exposure, ground, dogs], iconD2, areas: typeof osm === 'string' ? null : osm.areas, query };
}

function option(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

function context(args: string[]): Context {
  const sha = process.env.EAWS_REGIONS_SHA;
  return {
    regions: readRegions(option(args, '--regions') ?? REGIONS_DIR),
    regionsSource: sha ? `https://gitlab.com/eaws/eaws-regions/-/tree/${sha}` : 'https://gitlab.com/eaws/eaws-regions',
    date: new Date().toISOString().slice(0, 10),
    rules: dogRulesJson as DogRules,
  };
}

/** One entry verified: written back, its table written or printed. Exit 1 only for an entry it can't read. */
async function verify(args: string[]): Promise<void> {
  const file = args.find((a, i) => !a.startsWith('--') && !['--regions', '--out', '--sources'].includes(args[i - 1] ?? ''));
  let entry: unknown;
  try {
    entry = JSON.parse(readFileSync(file ?? '', 'utf8'));
  } catch {
    console.error('usage: npm run spot-verify -- <entry.json> [--regions <dir>] [--out <file>] [--sources <file>] (one spot entry, a JSON object)');
    process.exitCode = 1;
    return;
  }
  // A wrong shape can't be verified: spot-check says what's wrong with it.
  if (schemaErrors(entry).length) {
    console.error(`${file}: not a spot entry (npm run spot-check says why)`);
    process.exitCode = 1;
    return;
  }
  const spot = entry as Spot;
  const { findings, iconD2, query } = await verifySpot(spot, context(args)).catch((): SpotResult => {
    // Never a crash: every field this would have sourced stays to verify.
    const fields = VERIFIED_FIELDS.filter((f) => spot.lifts || (f !== 'pisteKm' && f !== 'liftCount'));
    return { findings: fields.map((f) => unsourced(f, 'the verifiers failed')), iconD2: { covered: null, source: iconD2Url(spot), note: 'the verifiers failed' }, areas: null };
  });
  const verified = applyFindings(spot, findings, settings, query ? { overpassQuery: query } : {});
  writeFileSync(option(args, '--out') ?? file!, `${JSON.stringify(verified.entry, null, 2)}\n`);
  const markdown = `${entryBlock(verified.entry)}\n\n${sourceTable(verified, iconD2)}\n`;
  const sources = option(args, '--sources');
  if (sources) writeFileSync(sources, markdown);
  else console.log(markdown);
}

/** Every catalogue spot as if new: the agreement per field, each spot's disagreements, the dog rules to seed. */
async function calibrate(args: string[]): Promise<void> {
  const ctx = context(args);
  if ('missing' in ctx.regions) console.log(`EAWS ${ctx.regions.missing}`);
  const notAt = new Set(modelsJson.expectedGaps.icon_d2.notAt);
  const results: { spot: Spot; findings: Finding[] }[] = [];
  const spotAreas: SpotAreas[] = [];
  const lines: string[] = [];
  let iconAgree = 0;
  for (const [i, spot] of catalogue.spots.entries()) {
    if (i > 0) await sleep(CALIBRATE_PAUSE_MS);
    const { findings, iconD2, areas } = await verifySpot(spot, ctx);
    results.push({ spot, findings });
    if (areas) spotAreas.push({ id: spot.id, areas });
    if (iconD2.covered === !notAt.has(spot.id)) iconAgree++;
    console.error(`calibrated ${spot.id} (${i + 1}/${catalogue.spots.length})`);
    // The sides' and the ground's notes too: their slopes and shares are what a threshold would be set from.
    const words = findings.map((f) => `${f.field} ${f.sourced ? `${JSON.stringify(f.value)}${f.field === 'exposure' || f.field === 'ground' ? ` [${f.note}]` : ''}` : `? (${f.reason})`}`);
    lines.push(`- ${spot.id}: ${words.join('; ')}; ICON-D2 ${iconD2.covered === null ? '?' : iconD2.covered ? 'covers' : 'outside'}`);
    lines.push(`  catalogue: ${findings.map((f) => `${f.field} ${JSON.stringify(spot[f.field])}`).join('; ')}`);
  }
  const rows = agreement(results);
  const seeds = seedDogRules(catalogue, spotAreas);
  console.log(
    [
      `### Calibration on ${catalogue.spots.length} catalogue spots, ${ctx.date}`,
      '',
      `Agreeing: topElevationM within ±${TOLERANCE.topElevationM} m, baseElevationM within ±${TOLERANCE.baseElevationM} m, pisteKm within ±${TOLERANCE.pisteKmShare * 100}%, liftCount within ±${TOLERANCE.liftCount}, exposure sharing a side, the rest exactly.`,
      '',
      '| field | applies | sourced | agree | agree / sourced |',
      '| --- | --- | --- | --- | --- |',
      ...rows.map((r) => `| ${r.field} | ${r.spots} | ${r.sourced} | ${r.agree} | ${r.sourced ? `${Math.round((r.agree / r.sourced) * 100)}%` : '–'} |`),
      `| ICON-D2 | ${catalogue.spots.length} | – | ${iconAgree} | – |`,
      '',
      `Weak (agreeing under 80%):${weakOf(rows).join(', ') || 'none'}`,
      '',
      ...lines,
      '',
      '### Dog rules the catalogue supports',
      '',
      JSON.stringify(seeds.rules, null, 2),
      '',
      `Disputed: ${seeds.disputed.map((d) => `${d.name} (${d.osm}): ${d.spots.join(', ')}`).join('; ') || 'none'}`,
    ].join('\n'),
  );
}

const args = process.argv.slice(2);
await (args.includes('--calibrate') ? calibrate(args) : verify(args));
