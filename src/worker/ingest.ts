// POST /api/ingest (#75, ADR 0012): the collector's signed run in, stored with `store()`. Outside Access:
// the signature is its only gate, so everything is checked before anything is stored.

import { checkRun } from '../core/run-check.ts';
import type { Store, StoreResult } from '../core/store.ts';
import { verifySignature } from './sign.ts';

/** A real run is about 130 kB; anything far bigger is refused before its signature is checked. */
export const MAX_BODY_BYTES = 2_000_000;
/** How far the signed time may be from the Worker's clock, either way. */
export const MAX_SKEW_MS = 10 * 60_000;

export const TIMESTAMP_HEADER = 'X-Powdog-Timestamp';
export const SIGNATURE_HEADER = 'X-Powdog-Signature';

export type IngestReply = { status: number; body: { result: StoreResult } | { error: string } };

const fail = (status: number, error: string): IngestReply => ({ status, body: { error } });

/**
 * Whether a history row starts like gzip (bytes 1f 8b, then 08 for deflate). Only our collector can post
 * (the signature), so this catches its likely bug, a row it forgot to compress; fully decompressing
 * every row cost 4–26 ms of the free plan's 10 ms (measured in #75).
 */
const looksGzipped = (gz: string) => gz.startsWith('H4sI');

export async function ingest(request: Request, key: string | undefined, store: Store, now: number): Promise<IngestReply> {
  if (!key) return fail(503, 'ingest is not set up: no key');
  // Without a stated length the body would be read whole before the cap; the collector always sends one.
  const length = request.headers.get('content-length');
  if (length === null) return fail(411, 'Content-Length required');
  if (Number(length) > MAX_BODY_BYTES) return fail(413, 'run too large');
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_BODY_BYTES) return fail(413, 'run too large');

  const timestamp = request.headers.get(TIMESTAMP_HEADER) ?? '';
  if (!/^\d{1,12}$/.test(timestamp) || Math.abs(now - Number(timestamp) * 1000) > MAX_SKEW_MS) return fail(401, 'missing or stale timestamp');
  const body = new TextDecoder().decode(bytes);
  if (!(await verifySignature(key, timestamp, body, request.headers.get(SIGNATURE_HEADER) ?? ''))) return fail(401, 'bad signature');

  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return fail(400, 'not JSON');
  }
  const checked = checkRun(json);
  if ('problem' in checked) return fail(400, `partial run: ${checked.problem}`);
  const raw = checked.run.history.find((row) => !looksGzipped(row.gz));
  if (raw) return fail(400, `partial run: the history row for ${raw.spotId} isn't gzip`);

  try {
    return { status: 200, body: { result: await store.store(checked.run) } };
  } catch (e) {
    if (e instanceof RangeError) return fail(400, e.message); // a run time that isn't one, or is ahead of the clock
    throw e;
  }
}
