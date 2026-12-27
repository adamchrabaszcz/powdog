// The owner's `/spot set <field>=<value> ...` on a spot request (#303, ADR 0022): code, not the model, reads it,
// forgiving about how a value is written (any case, units, a decimal comma, side words in English or Polish, other
// words for a value, from config/spot-set-words.json) and strict about what it means: anything it can't tell is
// refused with the allowed values and an example, never guessed. The values set on the entry leave `verify`, and the
// source table's rows say the owner set them. No I/O: `npm run spot-set` reads and writes the comment.

import schemaJson from '../../config/spots.schema.json' with { type: 'json' };
import wordsJson from '../../config/spot-set-words.json' with { type: 'json' };
import { type CheckContext, checkLinks } from './spot-verify/check-links.ts';
import { VERIFIED_FIELDS, type VerifiedField } from './spot-verify/finding.ts';
import { ENTRY_MARKER, ICON_D2_FIELD, SOURCES_END, SOURCES_START, cell, entryBlock, show, tableRow } from './spot-verify.ts';
import type { Spot } from './spots.ts';

/** config/spot-set-words.json: other names and words, matched ignoring case. */
export interface SpotSetWords {
  fields: Record<string, string>;
  sides: Record<string, string>;
  values: Record<string, Record<string, string>>;
  yes: string[];
  no: string[];
  units: Record<string, string[]>;
  examples: Record<string, string>;
}

/** The part of a field's JSON Schema a value is read by. */
export interface FieldSchema {
  type?: string;
  enum?: readonly unknown[];
  pattern?: string;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  minLength?: number;
  minItems?: number;
  uniqueItems?: boolean;
  items?: FieldSchema;
  oneOf?: readonly FieldSchema[];
  properties?: Record<string, FieldSchema>;
  required?: readonly string[];
}

export interface SpotSetSettings {
  words: SpotSetWords;
  /** The spot's fields as config/spots.schema.json has them. */
  properties: Record<string, FieldSchema>;
  /** The fields a spot must have: only the others may be set to `null`, which leaves them out. */
  required: readonly string[];
  /**
   * Never set, each with why: the id is the spot's key for good, `verify` follows the values, and a new point
   * (`lat`, `lon`) needs every field sourced there again, which only a check does (a set would leave the avalanche
   * region and ICON-D2's coverage of the old point looking verified).
   */
  never: Readonly<Record<string, string>>;
  /** The field whose values are sides, read with `words.sides`. */
  sidesField: string;
  /** The source column of a row the owner set. */
  source: string;
}

const spotSchema = schemaJson.$defs.spot;

export const DEFAULT_SPOT_SET: SpotSetSettings = {
  words: wordsJson as SpotSetWords,
  properties: spotSchema.properties as unknown as Record<string, FieldSchema>,
  required: spotSchema.required,
  never: {
    id: 'it’s the spot’s key for good',
    verify: 'a field set leaves it by itself',
    lat: 'a new point needs every field sourced there again: `/spot <lat, lon>` checks the request at it',
    lon: 'a new point needs every field sourced there again: `/spot <lat, lon>` checks the request at it',
    tourTops: 'edited in config/spots.json by hand (#372)',
  },
  sidesField: 'exposure',
  source: 'owner (/spot set)',
};

/** One value understood: the field, its clean value (undefined: left out) and the text it came from. */
export interface SetValue {
  field: string;
  value: unknown;
  raw: string;
}

export interface ParsedSet {
  values: SetValue[];
  /** Each one a value refused, or text it can't tell; empty when every value was understood. */
  errors: string[];
}

/** Text from the comment, quoted for a reply: in a code span, so no marker, mention or link comes out of it. */
const quote = (text: string) => `\`${text.replace(/`/g, "'").replace(/<!--/g, '&lt;!--')}\``;
const fold = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
const lookup = (table: Record<string, string>, text: string) => Object.entries(table).find(([word]) => fold(word) === fold(text))?.[1];

const settable = (s: SpotSetSettings) => Object.keys(s.properties).filter((f) => !(f in s.never));

/** The field a key names, in any case, by its own name or another from the words; undefined for none. */
function fieldOf(key: string, s: SpotSetSettings): string | undefined {
  return Object.keys(s.properties).find((f) => fold(f) === fold(key)) ?? lookup(s.words.fields, key);
}

/** The text before an `=`: its key is the longest run of last words naming a field, else the last word. */
function splitKey(text: string, s: SpotSetSettings): { before: string; key: string } {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const longest = Math.max(1, ...Object.keys(s.words.fields).map((k) => k.trim().split(/\s+/).length));
  for (let n = Math.min(longest, words.length); n > 1; n--) {
    const key = words.slice(-n).join(' ');
    if (fieldOf(key, s)) return { before: words.slice(0, -n).join(' '), key };
  }
  return { before: words.slice(0, -1).join(' '), key: words.at(-1) ?? '' };
}

interface Pair {
  key: string;
  raw: string;
  quoted: boolean;
}

/**
 * The `key=value` pairs after `/spot set`: a value runs to the next `key=` (spaces in it), or is in double quotes
 * (`name="Hala Długa"`, an `=` in it too). Text it can't place is an error.
 */
function pairsOf(text: string, s: SpotSetSettings): { pairs: Pair[]; errors: string[] } {
  const pairs: Pair[] = [];
  const errors: string[] = [];
  const first = text.indexOf('=');
  if (first < 0) return { pairs, errors: [`no \`field=value\` in it; e.g. \`/spot set ground=mixed exposure=N,NE\``] };
  const lead = splitKey(text.slice(0, first), s);
  if (lead.before) errors.push(`can't tell what ${quote(lead.before)} is: each value goes after its \`field=\``);
  let key = lead.key;
  let pos = first + 1;
  for (;;) {
    while (pos < text.length && /\s/.test(text[pos]!)) pos++;
    const quoted = text[pos] === '"';
    let raw: string;
    let tail: string;
    let next: number;
    if (quoted) {
      const end = text.indexOf('"', pos + 1);
      if (end < 0) {
        errors.push(`${quote(key)}: its value's quote isn't closed`);
        break;
      }
      raw = text.slice(pos + 1, end);
      next = text.indexOf('=', end + 1);
      tail = text.slice(end + 1, next < 0 ? undefined : next);
    } else {
      next = text.indexOf('=', pos);
      raw = '';
      tail = text.slice(pos, next < 0 ? undefined : next);
    }
    if (next < 0) {
      if (quoted && tail.trim()) errors.push(`can't tell what ${quote(tail.trim())} is: each value goes after its \`field=\``);
      pairs.push({ key, raw: quoted ? raw : tail.trim().replace(/\s+/g, ' '), quoted });
      break;
    }
    const split = splitKey(tail, s);
    if (quoted && split.before) errors.push(`can't tell what ${quote(split.before)} is: each value goes after its \`field=\``);
    pairs.push({ key, raw: quoted ? raw : split.before, quoted });
    key = split.key;
    pos = next + 1;
  }
  return { pairs, errors };
}

type Read = { value: unknown } | { why: string };

const isRead = (r: Read): r is { value: unknown } => 'value' in r;
const list = (values: readonly unknown[]) => values.map(String).join(', ');

/** A number, its unit allowed for the field (spaces aside) and a decimal comma read as a point. */
function readNumber(raw: string, field: string, schema: FieldSchema, s: SpotSetSettings): Read {
  const m = /^([+-]?\d+(?:[.,]\d+)?)\s*(.*)$/.exec(raw.trim());
  const units = (s.words.units[field] ?? []).map((u) => u.toLowerCase().replace(/\s+/g, ''));
  const unit = m?.[2]?.toLowerCase().replace(/\s+/g, '') ?? '';
  if (!m || (unit && !units.includes(unit))) return { why: `isn't a number${units.length ? ` (in ${list(s.words.units[field] ?? [])})` : ''}` };
  const n = Number(m[1]!.replace(',', '.'));
  if (schema.type === 'integer' && !Number.isInteger(n)) return { why: 'isn’t a whole number' };
  const tooLow = (schema.minimum !== undefined && n < schema.minimum) || (schema.exclusiveMinimum !== undefined && n <= schema.exclusiveMinimum);
  if (tooLow || (schema.maximum !== undefined && n > schema.maximum)) {
    const range = schema.minimum !== undefined ? `between ${schema.minimum} and ${schema.maximum}` : `over ${schema.exclusiveMinimum} and at most ${schema.maximum}`;
    return { why: `isn't ${range}` };
  }
  return { value: n };
}

/** A string, its pattern tried as written, then in upper and lower case (`pl-12` is `PL-12`). */
function readString(raw: string, schema: FieldSchema): Read {
  if (raw.length < (schema.minLength ?? 0)) return { why: 'is empty' };
  if (!schema.pattern) return { value: raw };
  const pattern = new RegExp(schema.pattern);
  const match = [raw, raw.toUpperCase(), raw.toLowerCase()].find((v) => pattern.test(v));
  return match === undefined ? { why: `doesn't match ${schema.pattern}` } : { value: match };
}

/** One of the field's values: its own, or another word for it from the words, in any case. */
function readEnum(raw: string, field: string, schema: FieldSchema, s: SpotSetSettings): Read {
  const words = { ...(field === s.sidesField ? s.words.sides : {}), ...s.words.values[field] };
  const own = (schema.enum ?? []).find((v) => fold(String(v)) === fold(raw));
  const value = own ?? lookup(words, raw);
  return value === undefined ? { why: `isn't one of ${list(schema.enum ?? [])}` } : { value };
}

/** A list: split on commas, and for a list of fixed values on spaces, slashes, "and" and "i" too. */
function readArray(raw: string, field: string, schema: FieldSchema, s: SpotSetSettings): Read {
  const items = schema.items ?? {};
  const inner = /^\[.*\]$/s.test(raw.trim()) ? raw.trim().slice(1, -1) : raw;
  const parts = inner
    .split(items.enum ? /[\s,/]+/ : /\s*,\s*/)
    .map((p) => p.trim().replace(/^["']|["']$/g, ''))
    .filter((p) => p && !(items.enum && ['and', 'i'].includes(p.toLowerCase())));
  const values: unknown[] = [];
  for (const part of parts) {
    const one = items.enum ? readEnum(part, field, items, s) : readString(part, items);
    if (!isRead(one)) return { why: `has ${quote(part)}, which ${one.why}` };
    if (!values.includes(one.value)) values.push(one.value);
  }
  if (values.length < (schema.minItems ?? 0)) return { why: 'has no values' };
  if (field === s.sidesField && values.includes('flat') && values.length > 1) return { why: 'has flat with other sides: flat stands alone' };
  return { value: values };
}

/** An object written as its parts in order: strings as `A/B` (`PL-12/PL-12-02`), numbers as `A, B`. */
function readObject(raw: string, field: string, schema: FieldSchema, s: SpotSetSettings): Read {
  const keys = schema.required ?? [];
  const props = schema.properties ?? {};
  const strings = keys.every((k) => props[k]?.type === 'string');
  const parts = raw.trim().split(strings ? /\s*\/\s*/ : /\s*[,;]\s*|\s+/);
  if (parts.length !== keys.length) return { why: `isn't ${keys.join(strings ? '/' : ', ')}` };
  const out: Record<string, unknown> = {};
  for (const [i, k] of keys.entries()) {
    const sub = props[k] ?? {};
    const one = sub.type === 'string' ? readString(parts[i]!, sub) : readNumber(parts[i]!, field, sub, s);
    if (!isRead(one)) return { why: `has ${k} ${quote(parts[i]!)}, which ${one.why}` };
    out[k] = one.value;
  }
  return { value: out };
}

/** The value by the field's type in the schema; `null` is null where the schema allows it, else leaves the field out. */
function readValue(field: string, raw: string, quoted: boolean, s: SpotSetSettings): Read {
  const schema = s.properties[field] ?? {};
  if (!raw.trim() && !quoted) return { why: 'is empty' };
  if (!quoted && fold(raw) === 'null') {
    if (schema.oneOf?.some((o) => o.type === 'null')) return { value: null };
    if (!s.required.includes(field)) return { value: undefined };
    return { why: "can't be null: every spot has one" };
  }
  const object = schema.oneOf?.find((o) => o.type === 'object') ?? (schema.type === 'object' ? schema : undefined);
  if (object) return readObject(raw, field, object, s);
  if (schema.enum) return readEnum(raw, field, schema, s);
  switch (schema.type) {
    case 'number':
    case 'integer':
      return readNumber(raw, field, schema, s);
    case 'boolean': {
      if (s.words.yes.some((w) => fold(w) === fold(raw))) return { value: true };
      if (s.words.no.some((w) => fold(w) === fold(raw))) return { value: false };
      return { why: `isn't yes or no (${list(s.words.yes)} / ${list(s.words.no)})` };
    }
    case 'array':
      return readArray(raw, field, schema, s);
    default:
      return readString(raw, schema);
  }
}

const example = (field: string, s: SpotSetSettings) => `e.g. \`${field}=${s.words.examples[field] ?? '…'}\``;

/**
 * A `/spot set` comment's values, each normalised by its field's type: the field, the clean value and the text it
 * came from, or why it's refused (the allowed values and an example). A key given twice: the last one counts.
 */
export function parseSet(body: string, s: SpotSetSettings = DEFAULT_SPOT_SET): ParsedSet {
  const prefix = /^\s*\/spot set(?=\s|$)/i.exec(body);
  if (!prefix) return { values: [], errors: ['it doesn’t start with `/spot set`'] };
  const { pairs, errors } = pairsOf(body.slice(prefix[0].length), s);
  const last = new Map<string, Pair & { field: string | undefined }>();
  for (const pair of pairs) {
    const field = fieldOf(pair.key, s);
    last.delete(field ?? pair.key);
    last.set(field ?? pair.key, { ...pair, field });
  }
  const values: SetValue[] = [];
  for (const { key, raw, quoted, field } of last.values()) {
    if (!key) errors.push('an `=` with no field before it');
    else if (field && field in s.never) errors.push(`\`${field}\` can't be set: ${s.never[field]}`);
    else if (!field) errors.push(`${quote(key)} isn't a field: ${settable(s).join(', ')} (a value with spaces before another field, or an \`=\` in it, goes in double quotes); ${example('ground', s)}`);
    else {
      const read = readValue(field, raw, quoted, s);
      if (isRead(read)) values.push({ field, value: read.value, raw });
      else errors.push(`${field}: ${quote(raw)} ${read.why}; ${example(field, s)}`);
    }
  }
  return { values, errors };
}

/** The entry with the values set (a value of undefined leaves its field out); each set field leaves `verify`. */
export function applySet(entry: Spot, values: SetValue[]): Spot {
  const out = JSON.parse(JSON.stringify(entry)) as Record<string, unknown>;
  for (const { field, value } of values) {
    if (value === undefined) delete out[field];
    else out[field] = value;
  }
  const verify = ((out.verify as string[] | undefined) ?? []).filter((f) => !values.some((v) => v.field === f));
  if (verify.length) out.verify = verify;
  else delete out.verify;
  return out as unknown as Spot;
}

/**
 * The markdown with the ```json block after its last `ENTRY_MARKER` (where `entryFromComment` reads it) holding the
 * entry; an error when there's none.
 */
export function withEntry(markdown: string, entry: Spot): { markdown: string } | { error: string } {
  const at = markdown.lastIndexOf(ENTRY_MARKER);
  if (at < 0) return { error: 'there is no verified entry (its marker is missing)' };
  const block = /^\s*```json[^\S\r\n]*\r?\n[\s\S]*?\r?\n```/.exec(markdown.slice(at + ENTRY_MARKER.length));
  if (!block) return { error: 'there is no ```json block after the entry marker' };
  return { markdown: `${markdown.slice(0, at)}${entryBlock(entry)}${markdown.slice(at + ENTRY_MARKER.length + block[0].length)}` };
}

/** A row's cells, `\|` inside one kept; the first and last (outside the pipes) dropped. */
const cellsOf = (line: string) => (line.startsWith('|') ? line.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim()) : []);

/**
 * The markdown with its source table's rows set by the owner: a field's row (its first cell the field, exactly)
 * gets the value and the owner as its source, its check links kept; a field with no row gets one before
 * ICON-D2's, with the field's check links (`checkLinks`) when code verifies it. Every marker stays where it was.
 * An error when there's no table.
 */
export function setTableRows(markdown: string, values: SetValue[], entry: Spot, s: Pick<SpotSetSettings, 'source'> = DEFAULT_SPOT_SET, ctx: CheckContext = {}): { markdown: string } | { error: string } {
  const start = markdown.lastIndexOf(SOURCES_START);
  const end = markdown.indexOf(SOURCES_END, start);
  if (start < 0 || end < 0) return { error: 'the result has no source table (its markers are missing)' };
  const lines = markdown.slice(start, end).split('\n');
  for (const { field, value } of values) {
    const at = lines.findIndex((l) => cellsOf(l)[0] === field);
    if (at >= 0) {
      const check = cellsOf(lines[at]!)[3] ?? '';
      lines[at] = `| ${cell(field)} | ${cell(show(value))} | ${cell(s.source)} | ${check} |`;
      continue;
    }
    const icon = lines.findIndex((l) => cellsOf(l)[0] === ICON_D2_FIELD);
    if (icon < 0) return { error: "the result's source table has no ICON-D2 row" };
    const verified = (VERIFIED_FIELDS as readonly string[]).includes(field);
    lines.splice(icon, 0, tableRow({ field, value: show(value), source: s.source, note: '', check: verified ? checkLinks(field as VerifiedField, entry, ctx) : [] }));
  }
  return { markdown: `${markdown.slice(0, start)}${lines.join('\n')}${markdown.slice(end)}` };
}

/** A clean value for the reply: a string as it is, the rest as the table shows it; no marker comes out of it. */
const shown = (value: unknown) => (typeof value === 'string' ? value : show(value)).replace(/<!--/g, '&lt;!--');

/** What a `/spot set` understood, one line per field: "- ground: mixed (from `Mixed`)". */
export const understood = (values: SetValue[]) => values.map((v) => `- ${v.field}: ${shown(v.value)} (from ${quote(v.raw)})`).join('\n');

/** The line in the sources for an earlier `/spot set` value a recheck skips (#303): never a failure. */
export const skippedNote = (error: string) => `Skipped from an earlier \`/spot set\`: ${error}`;
