// A proposed spot's fields sourced by code (#273, ADR 0022): each verifier's finding (`spot-verify/*.ts`) set on
// the model's entry and taken out of `verify`, the rest kept as the model made them and left in `verify`; the
// source table for the request's comment; and the entry read back from that comment when it's accepted. No I/O:
// `npm run spot-verify` fetches, `npm run spot-add` writes.

import { creditHost } from './lift-status.ts';
import type { Spot } from './spots.ts';
import { type CheckContext, type CheckLink, checkLinks } from './spot-verify/check-links.ts';
import type { Finding, VerifiedField } from './spot-verify/finding.ts';
import type { IconD2Finding } from './spot-verify/icon-d2.ts';
import { OSM_COPYRIGHT_URL, OSM_CREDIT } from './spot-verify/overpass.ts';
import { DEFAULT_SPOT_VERIFY, type SpotVerifySettings } from './spot-verify/settings.ts';

export { DEFAULT_SPOT_VERIFY, type SpotVerifySettings };

/** The comment's hidden markers: code finds the entry and the table by them, never by the model's text. */
export const ENTRY_MARKER = '<!-- spot-verify:entry -->';
export const SOURCES_START = '<!-- spot-verify:sources -->';
export const SOURCES_END = '<!-- /spot-verify:sources -->';
/** ICON-D2's coverage at the point, for `npm run spot-add`'s config/models.json and the workflow's "ready". */
export const iconD2Marker = (covered: boolean | null) => `<!-- spot-verify:icon-d2 ${covered === null ? 'unknown' : covered ? 'covered' : 'outside'} -->`;

/** One row of the source table. */
export interface SourceRow {
  field: string;
  value: string;
  source: string;
  note: string;
  /** Where the owner checks it, at the spot's coordinates (#301). */
  check: CheckLink[];
}

export interface Verified {
  entry: Spot;
  rows: SourceRow[];
  /** OpenStreetMap's data was used: the table credits it. */
  osm: boolean;
}

/** A value as the table shows it: JSON, "(none)" for a field left out. `/spot set` writes its rows with it too (#303). */
export const show = (v: unknown) => (v === undefined ? '(none)' : JSON.stringify(v));

/**
 * The findings set on the entry: a sourced field takes the source's value and leaves `verify`, unless it's one of
 * `weakFields` (it stays, with a note); an unsourced one keeps the model's value and is put in `verify` if the
 * model left it out. The entry itself isn't changed; `verify` is dropped when empty. Each row links where it's
 * checked (`checkLinks`, #301): the finding's own links first, then the field's at the spot's coordinates.
 */
export function applyFindings(entry: Spot, findings: Finding[], s: Pick<SpotVerifySettings, 'weakFields'> = DEFAULT_SPOT_VERIFY, ctx: CheckContext = {}): Verified {
  const out = JSON.parse(JSON.stringify(entry)) as Spot;
  const verify = new Set(out.verify ?? []);
  const rows: SourceRow[] = [];
  let osm = false;
  for (const f of findings) {
    const check = [...((f.sourced && f.check) || []), ...checkLinks(f.field, entry, ctx)];
    if (f.sourced) {
      (out as unknown as Record<VerifiedField, unknown>)[f.field] = f.value;
      const weak = s.weakFields.includes(f.field);
      if (weak || f.confirm) verify.add(f.field);
      else verify.delete(f.field);
      osm ||= !!f.osm;
      const why = f.confirm ? '; the owner confirms it (ADR 0022): still to verify' : weak ? '; a weak source (ADR 0022): still to verify' : '';
      rows.push({ field: f.field, value: show(f.value), source: f.source, note: `${f.note}${why}`, check });
    } else {
      verify.add(f.field);
      rows.push({ field: f.field, value: show(out[f.field]), source: 'to verify', note: f.reason, check });
    }
  }
  if (verify.size) out.verify = [...verify];
  else delete out.verify;
  return { entry: out, rows, osm };
}

/** A table cell's text: `|` escaped, one line. */
export const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const linked = (source: string) => (/^https:\/\/\S+$/.test(source) ? `[${creditHost(source)}](${source})` : source);

const links = (check: CheckLink[]) => check.map((l) => `[${l.label}](${l.url})`).join(' · ');

/** One row of the source table, as `sourceTable` writes it and `/spot set` adds it (#303). */
export const tableRow = (r: SourceRow) => `| ${cell(r.field)} | ${cell(r.value)} | ${cell(linked(r.source))}${r.note ? `: ${cell(r.note)}` : ''} | ${cell(links(r.check))} |`;

/** ICON-D2's row's first cell: the table's last row, before which `/spot set` adds a field's row (#303). */
export const ICON_D2_FIELD = 'ICON-D2 (config/models.json)';

/**
 * The table "field | value | source | check", ICON-D2's row last (its source is already at the point), the OSM
 * credit when used, between the hidden markers.
 */
export function sourceTable(v: Verified, iconD2: IconD2Finding): string {
  const icon: SourceRow = {
    field: ICON_D2_FIELD,
    value: iconD2.covered === null ? 'to verify' : iconD2.covered ? 'covers it' : 'outside its area',
    source: iconD2.source,
    note: iconD2.note,
    check: [],
  };
  return [
    SOURCES_START,
    '| field | value | source | check |',
    '| --- | --- | --- | --- |',
    ...v.rows.map(tableRow),
    tableRow(icon),
    ...(v.osm ? ['', `[${OSM_CREDIT}](${OSM_COPYRIGHT_URL})`] : []),
    iconD2Marker(iconD2.covered),
    SOURCES_END,
  ].join('\n');
}

/** The entry's block for the comment: the marker, then the entry in a ```json block the owner may edit. */
export const entryBlock = (entry: Spot) => `${ENTRY_MARKER}\n\`\`\`json\n${JSON.stringify(entry, null, 2)}\n\`\`\``;

/**
 * The entry from a result comment (#273): the ```json block right after the last `ENTRY_MARKER` (code's part
 * comes after the model's, whose markers the workflow strips), the owner's edits included, and ICON-D2's
 * coverage from its last marker (null: unknown or absent). An error, never the comment's text, when there's
 * none or it isn't JSON.
 */
export function entryFromComment(body: string): { entry: unknown; iconD2: boolean | null } | { error: string } {
  const at = body.lastIndexOf(ENTRY_MARKER);
  if (at < 0) return { error: 'the comment has no verified entry (its marker is missing)' };
  const block = /^\s*```json[^\S\r\n]*\r?\n([\s\S]*?)\r?\n```/.exec(body.slice(at + ENTRY_MARKER.length));
  if (!block) return { error: 'the comment has no ```json block after the entry marker' };
  let entry: unknown;
  try {
    entry = JSON.parse(block[1]!);
  } catch {
    return { error: "the comment's entry is not valid JSON" };
  }
  const coverage = [...body.matchAll(/<!-- spot-verify:icon-d2 (covered|outside|unknown) -->/g)].at(-1)?.[1];
  return { entry, iconD2: coverage === 'covered' ? true : coverage === 'outside' ? false : null };
}
