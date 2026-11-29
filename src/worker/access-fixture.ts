// A made-up Access team for the Worker's tests: a key pair made on the spot, and tokens signed with it.

import type { AccessConfig, KeyLookup } from './access.ts';

export const CFG: AccessConfig = { teamDomain: 'test.cloudflareaccess.com', aud: 'test-aud' };
export const KID = 'test-kid';

const RS256 = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const part = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));

export async function testTeam() {
  const pair = (await crypto.subtle.generateKey({ ...RS256, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const keyFor: KeyLookup = async (kid) => (kid === KID ? pair.publicKey : null);
  /** A token like Access sends; `claims` and `header` override the valid defaults. */
  const token = async (now: number, claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}) => {
    const body = { aud: [CFG.aud], iss: `https://${CFG.teamDomain}`, exp: now / 1000 + 600, email: 'rider@example.com', ...claims };
    const signed = `${part({ alg: 'RS256', kid: KID, ...header })}.${part(body)}`;
    const sig = new Uint8Array(await crypto.subtle.sign(RS256, pair.privateKey, new TextEncoder().encode(signed)));
    return `${signed}.${b64url(sig)}`;
  };
  return { pair, keyFor, token };
}
