// A small GeoTIFF reader for Copernicus GLO-30 height tiles (#337, ADR 0024: no height-file library): a classic TIFF's
// first image, float32, tiled or in strips, uncompressed or deflate, predictor 1 or 3. It takes the file's bytes and
// the inflate to use (Node's zlib at the command line), so the core stays free of I/O and of Node (ADR 0010).

import type { Raster } from './types.ts';

/** Undoes deflate (zlib) compression: `inflateSync` from node:zlib, or any other with the same contract. */
export type Inflate = (bytes: Uint8Array) => Uint8Array;

const TAG = {
  width: 256,
  height: 257,
  bitsPerSample: 258,
  compression: 259,
  stripOffsets: 273,
  rowsPerStrip: 278,
  stripByteCounts: 279,
  predictor: 317,
  tileWidth: 322,
  tileLength: 323,
  tileOffsets: 324,
  tileByteCounts: 325,
  sampleFormat: 339,
  pixelScale: 33550,
  tiepoint: 33922,
} as const;

/** Bytes per value of each TIFF field type. */
const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

type Tags = Map<number, number[]>;

function readTags(view: DataView, le: boolean): Tags {
  const ifd = view.getUint32(4, le);
  const count = view.getUint16(ifd, le);
  const tags: Tags = new Map();
  for (let i = 0; i < count; i++) {
    const at = ifd + 2 + i * 12;
    const tag = view.getUint16(at, le);
    const type = view.getUint16(at + 2, le);
    const n = view.getUint32(at + 4, le);
    const size = (TYPE_SIZE[type] ?? 0) * n;
    if (!size || type === 2) continue; // text tags carry nothing this reads
    const off = size <= 4 ? at + 8 : view.getUint32(at + 8, le);
    const values: number[] = [];
    for (let k = 0; k < n; k++) {
      if (type === 3) values.push(view.getUint16(off + k * 2, le));
      else if (type === 4) values.push(view.getUint32(off + k * 4, le));
      else if (type === 11) values.push(view.getFloat32(off + k * 4, le));
      else if (type === 12) values.push(view.getFloat64(off + k * 8, le));
      else if (type === 1 || type === 7) values.push(view.getUint8(off + k));
      else values.push(Number.NaN);
    }
    tags.set(tag, values);
  }
  return tags;
}

function first(tags: Tags, tag: number): number | undefined {
  return tags.get(tag)?.[0];
}

function required(tags: Tags, tag: number, what: string): number[] {
  const v = tags.get(tag);
  if (!v?.length) throw new Error(`GeoTIFF: no ${what}`);
  return v;
}

/** One tile's (or strip's) floats, row-major, `tw` wide and `th` high, from its decompressed bytes. */
function decodeBlock(raw: Uint8Array, tw: number, th: number, predictor: number, le: boolean): Float32Array {
  const out = new Float32Array(tw * th);
  const outView = new DataView(out.buffer);
  if (predictor === 3) {
    // the floating-point predictor: each row's bytes split by significance (big-endian order), then differenced
    const bpr = tw * 4;
    const bytes = Uint8Array.from(raw);
    for (let r = 0; r < th && (r + 1) * bpr <= bytes.length; r++) {
      const row = bytes.subarray(r * bpr, (r + 1) * bpr);
      for (let i = 1; i < bpr; i++) row[i] = (row[i]! + row[i - 1]!) & 0xff;
      for (let x = 0; x < tw; x++) {
        const at = (r * tw + x) * 4;
        // out is in the platform's order (little-endian everywhere Node runs); write it big-endian and read back
        outView.setUint8(at, row[x]!);
        outView.setUint8(at + 1, row[tw + x]!);
        outView.setUint8(at + 2, row[2 * tw + x]!);
        outView.setUint8(at + 3, row[3 * tw + x]!);
        out[r * tw + x] = outView.getFloat32(at, false);
      }
    }
    return out;
  }
  if (predictor !== 1) throw new Error(`GeoTIFF: predictor ${predictor} not supported on floats`);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  // the last strip may be short
  for (let i = 0; i < Math.min(tw * th, Math.floor(raw.byteLength / 4)); i++) out[i] = view.getFloat32(i * 4, le);
  return out;
}

/** The first image of a GeoTIFF as heights with its georeference. Throws on anything it can't read. */
export function readGeoTiff(bytes: Uint8Array, inflate: Inflate): Raster {
  if (bytes.length < 8) throw new Error('GeoTIFF: too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = String.fromCharCode(bytes[0]!, bytes[1]!);
  if (order !== 'II' && order !== 'MM') throw new Error('GeoTIFF: not a TIFF');
  const le = order === 'II';
  if (view.getUint16(2, le) !== 42) throw new Error('GeoTIFF: not a classic TIFF (BigTIFF?)');
  const tags = readTags(view, le);
  const w = required(tags, TAG.width, 'width')[0]!;
  const h = required(tags, TAG.height, 'height')[0]!;
  if (first(tags, TAG.bitsPerSample) !== 32 || (first(tags, TAG.sampleFormat) ?? 1) !== 3) throw new Error('GeoTIFF: expected float32 heights');
  const compression = first(tags, TAG.compression) ?? 1;
  if (compression !== 1 && compression !== 8 && compression !== 32946) throw new Error(`GeoTIFF: compression ${compression} not supported`);
  const predictor = first(tags, TAG.predictor) ?? 1;
  // strips are tiles as wide as the image, RowsPerStrip high
  const tiled = tags.has(TAG.tileWidth);
  const tw = tiled ? required(tags, TAG.tileWidth, 'tile width')[0]! : w;
  const th = tiled ? required(tags, TAG.tileLength, 'tile length')[0]! : (first(tags, TAG.rowsPerStrip) ?? h);
  const offsets = required(tags, tiled ? TAG.tileOffsets : TAG.stripOffsets, 'data offsets');
  const counts = required(tags, tiled ? TAG.tileByteCounts : TAG.stripByteCounts, 'data sizes');
  const data = new Float32Array(w * h);
  const across = Math.ceil(w / tw);
  for (let t = 0; t < offsets.length; t++) {
    const stored = bytes.subarray(offsets[t]!, offsets[t]! + (counts[t] ?? 0));
    const raw = compression === 1 ? stored : inflate(stored);
    const block = decodeBlock(raw, tw, th, predictor, le);
    const tx = (t % across) * tw;
    const ty = Math.floor(t / across) * th;
    for (let y = 0; y < th && ty + y < h; y++) for (let x = 0; x < tw && tx + x < w; x++) data[(ty + y) * w + tx + x] = block[y * tw + x]!;
  }
  const [dlon, dlat] = required(tags, TAG.pixelScale, 'pixel scale');
  const tie = required(tags, TAG.tiepoint, 'tie point');
  return { w, h, data, lon0: tie[3]!, lat0: tie[4]!, dlon: dlon!, dlat: dlat! };
}
