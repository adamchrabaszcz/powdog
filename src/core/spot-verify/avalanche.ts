// A new spot's avalanche feed and region (#273, ADR 0022): the EAWS micro-region at its point (`regionAt`), then
// the feed's bulletin for the day naming it. A safety value: anything short of that stays in `verify`, never
// guessed (AGENTS.md). No I/O.

import { bulletinUrl, parseBulletins } from '../avalanche.ts';
import type { AvalancheRegion } from '../spots.ts';
import { type Fetched, type Finding, sourced, toConfirm, unsourced } from './finding.ts';

/**
 * `found`: the region at the point, null where no polygon covers it, undefined when the region files couldn't be
 * read. `bulletin`: the feed's file for `date` (`bulletinUrl`); a 404 is no bulletin that day, as off-season,
 * when the region map's validity is enough. `regionsSource`: the region files' address, for the table.
 */
export function verifyAvalanche(found: AvalancheRegion | null | undefined, bulletin: Fetched | null, date: string, regionsSource: string): Finding {
  if (found === undefined) return unsourced('avalanche', 'the EAWS region files could not be read');
  // A point between two regions' polygons reads as none: shown, but never dropped from verify without the owner.
  if (found === null) return toConfirm('avalanche', null, 'no EAWS region at the point', `EAWS region map (${regionsSource}), valid on ${date}`);
  const url = bulletinUrl(found.feed, date);
  if (!bulletin || bulletin.kind === 'failed') return unsourced('avalanche', `the ${found.feed} bulletin could not be read${bulletin ? ` (${bulletin.reason})` : ''}`);
  if (bulletin.kind === 'missing') {
    return sourced('avalanche', found, regionsSource, `${found.region} is on the EAWS region map, valid on ${date}; no ${found.feed} bulletin for that day (off-season, or not published yet), so the map's validity is enough`);
  }
  const bulletins = parseBulletins(bulletin.json);
  if (!bulletins.length) return unsourced('avalanche', `the ${found.feed} bulletin of ${date} has no bulletins it could read`);
  if (!bulletins.some((b) => b.regions.includes(found.region))) return unsourced('avalanche', `the ${found.feed} bulletin of ${date} doesn't name ${found.region}`);
  return sourced('avalanche', found, url, `${found.region} from the EAWS region map, named in the bulletin of ${date}`);
}
