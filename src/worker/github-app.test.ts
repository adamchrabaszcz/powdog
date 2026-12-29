import { beforeAll, describe, expect, it } from 'vitest';
import { INSTALLATION_ID, ISSUE_NUMBER, fakeGitHub, readJwt, testAppKey } from './fake-github.ts';
import { GitHubError, addRequestLabel, appJwt, appKey, fileIssue, installationToken } from './github-app.ts';

// The GitHub App powdog-suggest from the Worker (#274, ADR 0023): its RS256 JWT, checked with the made-up key's
// public half, and the calls for one suggestion's token and issue.

const NOW = Date.parse('2026-12-23T12:00:00Z');
const REPO = { owner: 'example-owner', name: 'powdog' };
let key: Awaited<ReturnType<typeof testAppKey>>;
beforeAll(async () => {
  key = await testAppKey();
});

describe('the App’s JWT', () => {
  it('is RS256 with the claims core makes, its signature checking with the key’s public half', async () => {
    const jwt = await appJwt('123456', key.pem, NOW);
    const { header, claims, input, signature } = readJwt(jwt);
    expect(header).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(claims).toEqual({ iat: NOW / 1000 - 60, exp: NOW / 1000 + 540, iss: '123456' });
    expect(jwt).not.toMatch(/[+/=]/);
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key.publicKey, signature, new TextEncoder().encode(input))).toBe(true);
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key.publicKey, signature, new TextEncoder().encode(`${input}x`))).toBe(false);
  });

  it('refuses GitHub’s PKCS#1 key with how to convert it, and anything else, never the key in the message', async () => {
    await expect(appKey(key.pkcs1)).rejects.toThrow('the App key is PKCS#1 ("BEGIN RSA PRIVATE KEY"): convert it with openssl pkcs8 -topk8 -nocrypt (docs/self-hosting.md)');
    await expect(appKey('not a key')).rejects.toThrow('the App key is not a PKCS#8 PEM ("BEGIN PRIVATE KEY")');
    const error = await appKey(key.pkcs1).catch((e: Error) => e.message);
    expect(error).not.toContain(key.pem.split('\n')[1]!.slice(0, 20));
  });
});

describe('a suggestion’s token and issue', () => {
  it('finds the installation with the JWT, asks for an issues-write token for this repository, and files the issue with it', async () => {
    const { fetchFn, calls } = fakeGitHub();
    const token = await installationToken(fetchFn, { appId: '123456', privateKey: key.pem, repo: REPO }, NOW);
    expect(token).toBe('ghs_test_not_real');
    expect(await fileIssue(fetchFn, token, REPO, 'Spot: X', 'body')).toEqual({ number: ISSUE_NUMBER, labelled: true });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET https://api.github.com/repos/example-owner/powdog/installation',
      `POST https://api.github.com/app/installations/${INSTALLATION_ID}/access_tokens`,
      'POST https://api.github.com/repos/example-owner/powdog/issues',
    ]);
    expect(calls[0]!.auth).toMatch(/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(calls[1]!.auth).toBe(calls[0]!.auth);
    expect(calls[1]!.body).toEqual({ permissions: { issues: 'write' }, repositories: ['powdog'] });
    expect(calls[2]!.auth).toBe('Bearer ghs_test_not_real');
    expect(calls[2]!.body).toEqual({ title: 'Spot: X', body: 'body', labels: ['spot-request'] });
  });

  it('says when GitHub dropped the label, and adds it to the issue with the same token, expecting 200', async () => {
    const { fetchFn, calls } = fakeGitHub({ issueLabels: [] });
    expect(await fileIssue(fetchFn, 'ghs_test_not_real', REPO, 't', 'b')).toEqual({ number: ISSUE_NUMBER, labelled: false });
    await addRequestLabel(fetchFn, 'ghs_test_not_real', REPO, ISSUE_NUMBER);
    expect(calls[1]).toEqual({
      method: 'POST',
      url: `https://api.github.com/repos/example-owner/powdog/issues/${ISSUE_NUMBER}/labels`,
      auth: 'Bearer ghs_test_not_real',
      body: { labels: ['spot-request'] },
    });
    const refused = await addRequestLabel(fakeGitHub({ labelStatus: 403 }).fetchFn, 'ghs_test_not_real', REPO, ISSUE_NUMBER).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(GitHubError);
    expect(refused).toMatchObject({ message: 'GitHub label: HTTP 403', status: 403 });
  });

  it('names the step and the status when GitHub refuses, never a token', async () => {
    const cfg = { appId: '1', privateKey: key.pem, repo: REPO };
    await expect(installationToken(fakeGitHub({ installationStatus: 404 }).fetchFn, cfg, NOW)).rejects.toThrow(/^GitHub installation: HTTP 404$/);
    await expect(installationToken(fakeGitHub({ tokenStatus: 422 }).fetchFn, cfg, NOW)).rejects.toThrow(/^GitHub token: HTTP 422$/);
    await expect(fileIssue(fakeGitHub({ issueStatus: 410 }).fetchFn, 'ghs_test_not_real', REPO, 't', 'b')).rejects.toThrow(/^GitHub issue: HTTP 410$/);
    // Only 201 counts as filed.
    await expect(fileIssue(fakeGitHub({ issueStatus: 200 }).fetchFn, 'ghs_test_not_real', REPO, 't', 'b')).rejects.toThrow(/^GitHub issue: HTTP 200$/);
  });
});
