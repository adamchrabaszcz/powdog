// Test stand-ins for suggesting a spot (#274): a made-up App key made in the test with Web Crypto (PKCS#8 PEM and
// its public key, to verify the JWT), and GitHub's API and Open-Meteo's geocoding answering as asked, late if asked.
// Only the calls the Worker makes; every call kept, its body parsed.

/** A fresh RSA key for a test, as GitHub's would be once converted to PKCS#8; never a real one. */
export async function testAppKey(): Promise<{ pem: string; pkcs1: string; publicKey: CryptoKey }> {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer);
  const base64 = btoa(String.fromCharCode(...der)).replace(/(.{64})/g, '$1\n');
  const pem = `-----BEGIN PRIVATE KEY-----\n${base64}\n-----END PRIVATE KEY-----\n`;
  // The shape GitHub downloads: the same body under PKCS#1's header is enough for the refusal.
  const pkcs1 = `-----BEGIN RSA PRIVATE KEY-----\n${base64}\n-----END RSA PRIVATE KEY-----\n`;
  return { pem, pkcs1, publicKey: pair.publicKey };
}

export const INSTALLATION_ID = 4242;
export const ISSUE_NUMBER = 314159;

export interface FakeCall {
  method: string;
  url: string;
  auth: string | null;
  body: unknown;
}

/**
 * GitHub's API and Open-Meteo's geocoding: the installation (200), its token (201), the issue (201, its answer's
 * labels `issueLabels`, the request's label unless given) and adding its label (200), each with the status asked
 * for; the geocoding answers `geocoding` as JSON, or `geocodingStatus`, or throws when `geocodingDown`.
 */
export function fakeGitHub(
  opts: {
    installationStatus?: number;
    tokenStatus?: number;
    issueStatus?: number;
    issueLabels?: string[];
    labelStatus?: number;
    geocoding?: unknown;
    geocodingStatus?: number;
    geocodingDown?: boolean;
    /** Awaited before each answer: a slow GitHub, so requests at once overlap as they would live. */
    lag?: () => Promise<void>;
  } = {},
) {
  const calls: FakeCall[] = [];
  const fetchFn = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const auth = new Headers(init.headers).get('authorization');
    const body: unknown = init.body ? JSON.parse(init.body as string) : null;
    calls.push({ method, url, auth, body });
    if (opts.lag) await opts.lag();
    if (url.startsWith('https://geocoding-api.open-meteo.com/')) {
      if (opts.geocodingDown) throw new Error('network down');
      return Response.json(opts.geocoding ?? { generationtime_ms: 0.1 }, { status: opts.geocodingStatus ?? 200 });
    }
    if (url.endsWith('/installation')) return Response.json({ id: INSTALLATION_ID }, { status: opts.installationStatus ?? 200 });
    if (url.endsWith('/access_tokens')) return Response.json({ token: 'ghs_test_not_real', expires_at: '2026-12-23T13:00:00Z' }, { status: opts.tokenStatus ?? 201 });
    if (url.endsWith(`/issues/${ISSUE_NUMBER}/labels`)) return Response.json([{ name: 'spot-request' }], { status: opts.labelStatus ?? 200 });
    if (url.endsWith('/issues')) {
      const labels = (opts.issueLabels ?? ['spot-request']).map((name) => ({ name }));
      return Response.json({ number: ISSUE_NUMBER, labels, html_url: 'https://github.com/example-owner/powdog/issues/314159' }, { status: opts.issueStatus ?? 201 });
    }
    return Response.json({ message: 'Not Found' }, { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

/** A JWT's three parts, its header and claims read back. */
export function readJwt(jwt: string): { header: unknown; claims: unknown; input: string; signature: Uint8Array } {
  const [h, c, s] = jwt.split('.') as [string, string, string];
  const decode = (part: string) => Uint8Array.from(atob(part.replace(/-/g, '+').replace(/_/g, '/')), (ch) => ch.charCodeAt(0));
  const text = (part: string) => JSON.parse(new TextDecoder().decode(decode(part))) as unknown;
  return { header: text(h), claims: text(c), input: `${h}.${c}`, signature: decode(s) };
}
