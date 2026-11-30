// The ingest signature (#75, ADR 0012): HMAC-SHA256 over `timestamp + "." + body` with the key shared by
// the collector and the Worker. Web Crypto only, so the collector (#76) signs with this same code.

const encoder = new TextEncoder();
const hmacKey = (key: string, usage: 'sign' | 'verify') => crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, [usage]);
const signed = (timestamp: string, body: string) => encoder.encode(`${timestamp}.${body}`);

const toHex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex: string) => (/^([0-9a-f]{2})+$/.test(hex) ? Uint8Array.from(hex.match(/../g)!, (h) => parseInt(h, 16)) : null);

/** The signature for a body at a time, hex. */
export async function signature(key: string, timestamp: string, body: string): Promise<string> {
  return toHex(await crypto.subtle.sign('HMAC', await hmacKey(key, 'sign'), signed(timestamp, body)));
}

/** Whether a hex signature is right for this body and time; compared in constant time by `verify`. */
export async function verifySignature(key: string, timestamp: string, body: string, hex: string): Promise<boolean> {
  const sig = fromHex(hex);
  return sig !== null && crypto.subtle.verify('HMAC', await hmacKey(key, 'verify'), sig, signed(timestamp, body));
}
