import { beforeAll, describe, expect, it } from 'vitest';
import { CFG, KID, testTeam } from './access-fixture.ts';
import { KEY_REFETCH_MS, accessIdentity, accessKeys } from './access.ts';

// Only a token Access signed for this application, still valid, gives a user (#64), or a service
// token's Client ID (#25).

const NOW = Date.parse('2026-11-29T12:00:00Z');
let team: Awaited<ReturnType<typeof testTeam>>;
beforeAll(async () => {
  team = await testTeam();
});
const email = (token: string | null) => accessIdentity(token, CFG, team.keyFor, NOW);

describe('accessIdentity', () => {
  it('gives the email from a valid token, lower-cased', async () => {
    expect(await email(await team.token(NOW, { email: 'Rider@Example.com' }))).toEqual({ email: 'rider@example.com' });
    expect(await email(await team.token(NOW, { aud: CFG.aud }))).toEqual({ email: 'rider@example.com' }); // aud as a string
  });

  it('gives a service token’s Client ID when there is no email', async () => {
    expect(await email(await team.token(NOW, { email: undefined, common_name: 'abc123.access' }))).toEqual({ serviceToken: 'abc123.access' });
    // A service token's identity still needs everything else checked.
    expect(await email(await team.token(NOW, { email: undefined, common_name: 'abc123.access', aud: ['other-app'] }))).toBeNull();
    expect(await email(await team.token(NOW, { email: undefined, common_name: '' }))).toBeNull();
  });

  it('refuses no token and anything that is not a token', async () => {
    for (const t of [null, '', 'a.b', 'not.a.token', '...']) expect(await email(t)).toBeNull();
  });

  it('refuses another application, another issuer, an expired or not-yet-valid token, no email', async () => {
    for (const claims of [
      { aud: ['other-app'] },
      { iss: 'https://evil.cloudflareaccess.com' },
      { exp: NOW / 1000 },
      { exp: undefined },
      { nbf: NOW / 1000 + 60 },
      { email: undefined },
    ])
      expect(await email(await team.token(NOW, claims))).toBeNull();
  });

  it('refuses another signing method, an unknown key and a changed body', async () => {
    expect(await email(await team.token(NOW, {}, { alg: 'none' }))).toBeNull();
    expect(await email(await team.token(NOW, {}, { kid: 'other' }))).toBeNull();
    const [head, , sig] = (await team.token(NOW)).split('.');
    const forged = btoa(JSON.stringify({ aud: [CFG.aud], iss: `https://${CFG.teamDomain}`, exp: NOW / 1000 + 600, email: 'owner@example.com' }));
    expect(await email(`${head}.${forged.replace(/=+$/, '')}.${sig}`)).toBeNull();
  });
});

describe('accessKeys', () => {
  it('fetches the team’s keys once, and again for a key id it has not seen, at most once a minute', async () => {
    const jwk = { ...(await crypto.subtle.exportKey('jwk', team.pair.publicKey)), kid: KID };
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({ keys: [jwk] }));
    }) as unknown as typeof fetch;
    let clock = NOW;
    const keyFor = accessKeys(CFG.teamDomain, fetchFn, () => clock);
    expect(await keyFor(KID)).not.toBeNull();
    expect(await keyFor(KID)).not.toBeNull();
    expect(urls).toEqual([`https://${CFG.teamDomain}/cdn-cgi/access/certs`]);
    // Made-up key ids in junk requests: no fetch for each one…
    expect(await keyFor('made-up-1')).toBeNull();
    expect(await keyFor('made-up-2')).toBeNull();
    expect(urls).toHaveLength(1);
    // …but a rotated key is picked up a minute later.
    clock += KEY_REFETCH_MS;
    expect(await keyFor('rotated')).toBeNull();
    expect(urls).toHaveLength(2);
  });
});
