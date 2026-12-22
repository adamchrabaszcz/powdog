import { describe, expect, it } from 'vitest';
import { CLOUDFLARE_API, addToAccessGroup } from './access-group.ts';
import { FAKE_GROUP, fakeAccessApi } from './fake-cloudflare.ts';

// The Access group of accepted people (#270) against a fake Cloudflare API: nothing leaves the test.

const CFG = { accountId: 'acct-1', groupId: 'group-1', token: 'test-token-not-real' };
const URL_ = `${CLOUDFLARE_API}/accounts/acct-1/access/groups/group-1`;
const GROUP = FAKE_GROUP;

describe('addToAccessGroup', () => {
  it('reads the group, then writes it back with its name and rules kept and the email added to include', async () => {
    const { fetchFn, calls } = fakeAccessApi();
    await addToAccessGroup(fetchFn, CFG, 'new@example.com');
    expect(calls.map((c) => [c.method, c.url, c.auth])).toEqual([
      ['GET', URL_, 'Bearer test-token-not-real'],
      ['PUT', URL_, 'Bearer test-token-not-real'],
    ]);
    expect(calls[1]!.body).toEqual({
      name: 'powdog users',
      include: [{ email: { email: 'owner@example.com' } }, { email: { email: 'new@example.com' } }],
      exclude: [{ geo: { country_code: 'XX' } }],
      require: [],
    });
  });

  it('writes nothing when the email is already in it, in any case', async () => {
    const { fetchFn, calls } = fakeAccessApi({ group: { ...GROUP, include: [{ email: { email: 'New@Example.com' } }] } });
    await addToAccessGroup(fetchFn, CFG, 'new@example.com');
    expect(calls.map((c) => c.method)).toEqual(['GET']);
  });

  it('throws on a failed read or write, an unexpected group, naming the step and status, never the token or email', async () => {
    const cases: [Parameters<typeof fakeAccessApi>[0], RegExp][] = [
      [{ getStatus: 403 }, /^Access group read: HTTP 403$/],
      [{ putStatus: 500 }, /^Access group update: HTTP 500$/],
      [{ group: { name: 'x' } }, /^Access group read: unexpected answer$/],
    ];
    for (const [opts, message] of cases) {
      const { fetchFn } = fakeAccessApi(opts);
      const error = await addToAccessGroup(fetchFn, CFG, 'new@example.com').then(
        () => null,
        (e: Error) => e,
      );
      expect(error?.message).toMatch(message);
      expect(error?.message).not.toContain('test-token-not-real');
      expect(error?.message).not.toContain('new@example.com');
    }
  });
});
