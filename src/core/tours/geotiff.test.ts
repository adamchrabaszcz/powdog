import { describe, expect, it } from 'vitest';
import { readGeoTiff } from './geotiff.ts';

// A tiny GeoTIFF built here the way Copernicus writes its tiles: float32, tiled, deflate, little-endian. The core's
// tests run without Node (ADR 0010), so the deflate here is zlib's format with stored (uncompressed) blocks, and
// the inflate reads those; the command line passes Node's zlib.

const adler32 = (b: Uint8Array) => {
  let a = 1;
  let s = 0;
  for (const v of b) {
    a = (a + v) % 65521;
    s = (s + a) % 65521;
  }
  return ((s << 16) | a) >>> 0;
};

/** A zlib stream of stored deflate blocks (RFC 1950/1951). */
function deflateStored(data: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(data.length / 65535));
  const out = new Uint8Array(2 + blocks * 5 + data.length + 4);
  const view = new DataView(out.buffer);
  out.set([0x78, 0x01]);
  let at = 2;
  for (let k = 0; k < blocks; k++) {
    const part = data.subarray(k * 65535, (k + 1) * 65535);
    out[at] = k === blocks - 1 ? 1 : 0;
    view.setUint16(at + 1, part.length, true);
    view.setUint16(at + 3, ~part.length & 0xffff, true);
    out.set(part, at + 5);
    at += 5 + part.length;
  }
  view.setUint32(at, adler32(data), false);
  return out;
}

/** Reads a zlib stream of stored blocks back, checking its header, lengths and checksum. */
function inflateStored(z: Uint8Array): Uint8Array {
  if (z[0] !== 0x78) throw new Error('not zlib');
  const view = new DataView(z.buffer, z.byteOffset, z.byteLength);
  const parts: Uint8Array[] = [];
  let at = 2;
  for (let last = false; !last; ) {
    last = (z[at]! & 1) === 1;
    if ((z[at]! >> 1) & 3) throw new Error('only stored blocks');
    const len = view.getUint16(at + 1, true);
    if ((~len & 0xffff) !== view.getUint16(at + 3, true)) throw new Error('bad block length');
    parts.push(z.subarray(at + 5, at + 5 + len));
    at += 5 + len;
  }
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  if (view.getUint32(at, false) !== adler32(out)) throw new Error('bad checksum');
  return out;
}

interface Tag {
  tag: number;
  type: 3 | 4 | 12;
  values: number[];
}

function geoTiff(opts: { w: number; h: number; tw: number; th: number; values: number[]; predictor: 1 | 3; compress: boolean }): Uint8Array {
  const { w, h, tw, th, values, predictor, compress } = opts;
  const across = Math.ceil(w / tw);
  const down = Math.ceil(h / th);
  const tiles: Uint8Array[] = [];
  for (let ty = 0; ty < down; ty++)
    for (let tx = 0; tx < across; tx++) {
      const raw = new Uint8Array(tw * th * 4);
      const view = new DataView(raw.buffer);
      for (let y = 0; y < th; y++)
        for (let x = 0; x < tw; x++) {
          const gx = tx * tw + x;
          const gy = ty * th + y;
          const v = gx < w && gy < h ? values[gy * w + gx]! : 0;
          if (predictor === 1) view.setFloat32((y * tw + x) * 4, v, true);
          else {
            // split by significance, big-endian, then differenced along the row
            const be = new DataView(new ArrayBuffer(4));
            be.setFloat32(0, v, false);
            for (let b = 0; b < 4; b++) raw[y * tw * 4 + b * tw + x] = be.getUint8(b);
          }
        }
      if (predictor === 3)
        for (let y = 0; y < th; y++) for (let i = tw * 4 - 1; i > 0; i--) raw[y * tw * 4 + i] = (raw[y * tw * 4 + i]! - raw[y * tw * 4 + i - 1]!) & 0xff;
      tiles.push(compress ? deflateStored(raw) : raw);
    }
  const tags: Tag[] = [
    { tag: 256, type: 4, values: [w] },
    { tag: 257, type: 4, values: [h] },
    { tag: 258, type: 3, values: [32] },
    { tag: 259, type: 3, values: [compress ? 8 : 1] },
    { tag: 277, type: 3, values: [1] },
    { tag: 317, type: 3, values: [predictor] },
    { tag: 322, type: 3, values: [tw] },
    { tag: 323, type: 3, values: [th] },
    { tag: 324, type: 4, values: tiles.map(() => 0) },
    { tag: 325, type: 4, values: tiles.map((t) => t.length) },
    { tag: 339, type: 3, values: [3] },
    { tag: 33550, type: 12, values: [0.5, 0.25, 0] },
    { tag: 33922, type: 12, values: [0, 0, 0, 15, 51, 0] },
  ];
  const size = (t: Tag) => t.values.length * (t.type === 3 ? 2 : t.type === 4 ? 4 : 8);
  const ifdAt = 8;
  let extra = ifdAt + 2 + tags.length * 12 + 4;
  const extraAt = new Map<number, number>();
  for (const t of tags)
    if (size(t) > 4) {
      extraAt.set(t.tag, extra);
      extra += size(t);
    }
  let dataAt = extra;
  const offsets = tiles.map((t) => {
    const at = dataAt;
    dataAt += t.length;
    return at;
  });
  tags.find((t) => t.tag === 324)!.values = offsets;
  const bytes = new Uint8Array(dataAt);
  const view = new DataView(bytes.buffer);
  bytes.set([0x49, 0x49]);
  view.setUint16(2, 42, true);
  view.setUint32(4, ifdAt, true);
  view.setUint16(ifdAt, tags.length, true);
  tags.forEach((t, k) => {
    const at = ifdAt + 2 + k * 12;
    view.setUint16(at, t.tag, true);
    view.setUint16(at + 2, t.type, true);
    view.setUint32(at + 4, t.values.length, true);
    const where = size(t) > 4 ? extraAt.get(t.tag)! : at + 8;
    if (size(t) > 4) view.setUint32(at + 8, where, true);
    t.values.forEach((v, i) => {
      if (t.type === 3) view.setUint16(where + i * 2, v, true);
      else if (t.type === 4) view.setUint32(where + i * 4, v, true);
      else view.setFloat64(where + i * 8, v, true);
    });
  });
  tiles.forEach((t, k) => bytes.set(t, offsets[k]!));
  return bytes;
}

const values = Array.from({ length: 5 * 3 }, (_, i) => 800 + i * 12.5);

describe('readGeoTiff (#337)', () => {
  it('reads a tiled deflate float32 GeoTIFF, edge tiles cut to the image, with its georeference', () => {
    const r = readGeoTiff(geoTiff({ w: 5, h: 3, tw: 4, th: 2, values, predictor: 1, compress: true }), inflateStored);
    expect({ w: r.w, h: r.h, lon0: r.lon0, lat0: r.lat0, dlon: r.dlon, dlat: r.dlat }).toEqual({ w: 5, h: 3, lon0: 15, lat0: 51, dlon: 0.5, dlat: 0.25 });
    expect([...r.data]).toEqual(values);
  });

  it('undoes the floating-point predictor (3)', () => {
    const r = readGeoTiff(geoTiff({ w: 5, h: 3, tw: 4, th: 2, values, predictor: 3, compress: true }), inflateStored);
    expect([...r.data]).toEqual(values);
  });

  it('reads an uncompressed one without calling inflate', () => {
    const r = readGeoTiff(geoTiff({ w: 5, h: 3, tw: 4, th: 2, values, predictor: 1, compress: false }), () => {
      throw new Error('not compressed');
    });
    expect([...r.data]).toEqual(values);
  });

  it('refuses what isn’t a TIFF', () => {
    expect(() => readGeoTiff(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), inflateStored)).toThrow(/not a TIFF/);
  });
});
