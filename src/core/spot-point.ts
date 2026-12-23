// The point a spot request gives (#272, ADR 0021): plain "lat, lon" or a full map link, read by code so
// the model never reads coordinates out of someone else's text. No I/O and no fetching: a short share
// link (maps.app.goo.gl) can't be resolved, so it's no point, and the bot searches by the name.

/** The catalogue schema's lat/lon ranges (config/spots.schema.json, checked in the tests). */
export const POINT_RANGE = { lat: { min: 35, max: 72 }, lon: { min: -11, max: 45 } } as const;

export interface Point {
  lat: number;
  lon: number;
}

const NUM = '(-?\\d{1,3}(?:\\.\\d+)?)';
// A comma between two numbers in a link, maybe URL-encoded, maybe followed by an encoded space.
const COMMA = '(?:,|%2C)(?:\\+|%20)?';

function point(lat: string | undefined, lon: string | undefined): Point | null {
  if (lat === undefined || lon === undefined) return null;
  const p = { lat: Number(lat), lon: Number(lon) };
  const { lat: la, lon: lo } = POINT_RANGE;
  return p.lat >= la.min && p.lat <= la.max && p.lon >= lo.min && p.lon <= lo.max ? p : null;
}

const match = (text: string, pattern: string) => text.match(new RegExp(pattern, 'i'));

/** Google Maps: a place's own point (`!3d…!4d…`) over a query (`q=`, `query=`) over the view (`/@lat,lon,`). */
function fromGoogle(text: string): Point | null {
  const place = match(text, `!3d${NUM}!4d${NUM}`);
  if (place) return point(place[1], place[2]);
  const query = match(text, `[?&](?:q|query)=${NUM}${COMMA}${NUM}`);
  if (query) return point(query[1], query[2]);
  const view = match(text, `/@${NUM},${NUM},`);
  return view ? point(view[1], view[2]) : null;
}

/** OpenStreetMap: a marker (`mlat=`, `mlon=`) over the view (`#map=zoom/lat/lon`). */
function fromOsm(text: string): Point | null {
  const mlat = match(text, `[?&]mlat=${NUM}`);
  const mlon = match(text, `[?&]mlon=${NUM}`);
  if (mlat && mlon) return point(mlat[1], mlon[1]);
  const view = match(text, `#map=\\d+(?:\\.\\d+)?/${NUM}/${NUM}`);
  return view ? point(view[1], view[2]) : null;
}

/** Mapy.cz / mapy.com: a picked point (`source=coor&id=lon,lat`) over the view (`x=lon&y=lat`): longitude first. */
function fromMapy(text: string): Point | null {
  if (!/mapy\.(cz|com)/i.test(text)) return null;
  const coor = /[?&]source=coor(&|$)/i.test(text) ? match(text, `[?&]id=${NUM}${COMMA}${NUM}`) : null;
  if (coor) return point(coor[2], coor[1]);
  const x = match(text, `[?&]x=${NUM}`);
  const y = match(text, `[?&]y=${NUM}`);
  return x && y ? point(y[1], x[1]) : null;
}

/** The point in a request's text: "lat, lon" (or "lat lon", "lat;lon"), or a Google Maps, OpenStreetMap or Mapy link. */
export function pointFrom(text: string): Point | null {
  const t = text.trim();
  if (!t) return null;
  // Whole-text only: a decimal comma ("49,528, 19,317") or extra words make it no point, never a guess.
  const plain = t.match(new RegExp(`^${NUM}\\s*(?:[,;]\\s*|\\s+)${NUM}$`));
  if (plain) return point(plain[1], plain[2]);
  return fromGoogle(t) ?? fromOsm(t) ?? fromMapy(t);
}

/** The text under an issue form's "### Coordinates" heading; empty for GitHub's "_No response_" or no section. */
export function coordinatesSection(body: string): string {
  const section = body.replace(/\r\n/g, '\n').match(/^### Coordinates[ \t]*\n([\s\S]*?)(?=^### |(?![\s\S]))/m)?.[1]?.trim() ?? '';
  return section === '_No response_' ? '' : section;
}
