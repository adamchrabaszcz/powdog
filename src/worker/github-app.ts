// The GitHub App `powdog-suggest` from the Worker (#274, ADR 0023): its JWT signed with RS256 (Web Crypto, the
// key as PKCS#8), the installation token asked for per suggestion (issues write, this repository only), and the
// issue filed with it. The claims and the requests' shapes are core's (`github-app.ts`). An error names the step
// and the status, never the key, a token or the issue's text.

import { type Repo, appJwtClaims, issueRequest, tokenRequest } from '../core/github-app.ts';
import { GITHUB_API } from './start-collector.ts';

const PKCS1 = '-----BEGIN RSA PRIVATE KEY-----';
const PKCS8 = /-----BEGIN PRIVATE KEY-----([^-]+)-----END PRIVATE KEY-----/;

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jsonPart = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

/**
 * The App's private key for signing. GitHub hands out PKCS#1 ("BEGIN RSA PRIVATE KEY"), which Web Crypto can't
 * import: refused with how to convert it (README), never the key in the message.
 */
export async function appKey(pem: string): Promise<CryptoKey> {
  if (pem.includes(PKCS1)) throw new Error('the App key is PKCS#1 ("BEGIN RSA PRIVATE KEY"): convert it with openssl pkcs8 -topk8 -nocrypt (README)');
  const body = PKCS8.exec(pem)?.[1];
  if (!body) throw new Error('the App key is not a PKCS#8 PEM ("BEGIN PRIVATE KEY")');
  const der = Uint8Array.from(atob(body.replace(/\s+/g, '')), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
}

/** The App's JWT (RS256) for `now`: what asks GitHub for an installation and its token. */
export async function appJwt(appId: string, pem: string, now: number): Promise<string> {
  const input = `${jsonPart({ alg: 'RS256', typ: 'JWT' })}.${jsonPart(appJwtClaims(appId, now))}`;
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', await appKey(pem), new TextEncoder().encode(input));
  return `${input}.${base64url(new Uint8Array(signature))}`;
}

/** GitHub's REST API, as the collector's start calls it: JSON, the API version, a User-Agent (it refuses requests without one). */
async function github(fetchFn: typeof fetch, step: string, path: string, auth: string, body?: unknown): Promise<unknown> {
  const res = await fetchFn(`${GITHUB_API}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${auth}`,
      'user-agent': 'powdog-worker',
      'x-github-api-version': '2022-11-28',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const expected = body === undefined ? 200 : 201;
  if (res.status !== expected) throw new Error(`GitHub ${step}: HTTP ${res.status}`);
  return res.json().catch(() => {
    throw new Error(`GitHub ${step}: an answer it can't read`);
  });
}

export interface AppConfig {
  appId: string;
  privateKey: string;
  repo: Repo;
}

/** An installation token for one request: the App's installation on the repository, then a token scoped to issues write there. */
export async function installationToken(fetchFn: typeof fetch, cfg: AppConfig, now: number): Promise<string> {
  const jwt = await appJwt(cfg.appId, cfg.privateKey, now);
  const installation = (await github(fetchFn, 'installation', `/repos/${cfg.repo.owner}/${cfg.repo.name}/installation`, jwt)) as { id?: unknown };
  if (typeof installation.id !== 'number') throw new Error("GitHub installation: an answer it can't read");
  const token = (await github(fetchFn, 'token', `/app/installations/${installation.id}/access_tokens`, jwt, tokenRequest(cfg.repo))) as { token?: unknown };
  if (typeof token.token !== 'string') throw new Error("GitHub token: an answer it can't read");
  return token.token;
}

/** Files the issue with the installation token: its number once GitHub answered 201. */
export async function fileIssue(fetchFn: typeof fetch, token: string, repo: Repo, title: string, body: string): Promise<number> {
  const issue = (await github(fetchFn, 'issue', `/repos/${repo.owner}/${repo.name}/issues`, token, issueRequest(title, body))) as { number?: unknown };
  if (typeof issue.number !== 'number') throw new Error("GitHub issue: an answer it can't read");
  return issue.number;
}
