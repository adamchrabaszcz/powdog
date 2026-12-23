import { describe, expect, it } from 'vitest';
import { DEFAULT_APP_JWT, appJwtClaims, hasRequestLabel, issueRequest, issueUrl, labelRequest, repoOf, tokenRequest } from './github-app.ts';

// The GitHub App powdog-suggest as plain data (#274, ADR 0023): the JWT's claims and the requests' shapes.

describe('the App’s JWT claims', () => {
  it('are issued a minute back, valid 9 minutes from now, by the App', () => {
    const now = Date.parse('2026-12-23T12:00:00.750Z');
    const s = now / 1000 - 0.75;
    expect(appJwtClaims('123456', now)).toEqual({ iat: s - 60, exp: s + 540, iss: '123456' });
    expect(DEFAULT_APP_JWT.lifetimeS).toBeLessThanOrEqual(9 * 60);
  });
});

describe('the requests', () => {
  it('read the repository as owner/name, and nothing else', () => {
    expect(repoOf('adamchrabaszcz/powdog')).toEqual({ owner: 'adamchrabaszcz', name: 'powdog' });
    expect(repoOf(' a-b/c.d_e ')).toEqual({ owner: 'a-b', name: 'c.d_e' });
    for (const bad of [undefined, '', 'powdog', 'a/b/c', 'a/', '/b', 'a b/c', 'a/b?x']) expect(repoOf(bad), String(bad)).toBeNull();
  });

  it('ask for a token that can write issues in this one repository, nothing else', () => {
    expect(tokenRequest({ owner: 'o', name: 'powdog' })).toEqual({ permissions: { issues: 'write' }, repositories: ['powdog'] });
  });

  it('file the issue with the spot-request label, which starts the bot', () => {
    expect(issueRequest('Spot: X', 'body')).toEqual({ title: 'Spot: X', body: 'body', labels: ['spot-request'] });
    expect(issueUrl({ owner: 'o', name: 'r' }, 7)).toBe('https://github.com/o/r/issues/7');
  });

  it('tell whether GitHub kept the label, and add it when it didn’t', () => {
    expect(hasRequestLabel({ number: 1, labels: [{ name: 'enhancement' }, { name: 'spot-request' }] })).toBe(true);
    for (const answer of [{ labels: [] }, { labels: [{ name: 'enhancement' }] }, { labels: ['spot-request'] }, { labels: null }, {}, null, 'x'])
      expect(hasRequestLabel(answer), JSON.stringify(answer)).toBe(false);
    expect(labelRequest()).toEqual({ labels: ['spot-request'] });
  });
});
