import { describe, expect, it } from 'vitest';
import { fakeD1 } from './fake-cloudflare.ts';
import { favouritesOf, saveSettings, setFavourite, settingsOf, userFor } from './users.ts';

// A user's settings on their row (#224, ADR 0015), on the real migration SQL.

describe('settings on the user', () => {
  const setup = async () => {
    const { d1, sqlite } = fakeD1();
    const user = await userFor(d1, 'rider@example.com', Date.parse('2026-12-10T08:00:00Z'));
    const raw = () => (sqlite.prepare('SELECT settings FROM users').get() as { settings: string | null }).settings;
    return { d1, user, raw };
  };

  it('starts at the defaults, stored as null', async () => {
    const { d1, user, raw } = await setup();
    expect(raw()).toBeNull();
    expect(await settingsOf(d1, user.id)).toEqual({});
  });

  it('stores only what changed as JSON, and nothing as null', async () => {
    const { d1, user, raw } = await setup();
    await saveSettings(d1, user.id, { welcomeHidden: true });
    expect(raw()).toBe('{"welcomeHidden":true}');
    expect(await settingsOf(d1, user.id)).toEqual({ welcomeHidden: true });
    await saveSettings(d1, user.id, {});
    expect(raw()).toBeNull();
  });

  it('reads an unknown user as the defaults', async () => {
    const { d1 } = await setup();
    expect(await settingsOf(d1, 'nobody')).toEqual({});
  });
});

describe('favourite spots (#268)', () => {
  it('adds and removes a user’s own, each once, and never another user’s', async () => {
    const { d1 } = fakeD1();
    const rider = await userFor(d1, 'rider@example.com', Date.parse('2026-12-10T08:00:00Z'));
    const other = await userFor(d1, 'other@example.com', Date.parse('2026-12-10T08:00:00Z'));
    expect(await favouritesOf(d1, rider.id)).toEqual([]);
    await setFavourite(d1, rider.id, 'spot-b', true);
    await setFavourite(d1, rider.id, 'spot-a', true);
    await setFavourite(d1, rider.id, 'spot-a', true); // again: no second row, no error
    await setFavourite(d1, other.id, 'spot-c', true);
    expect(await favouritesOf(d1, rider.id)).toEqual(['spot-a', 'spot-b']);
    await setFavourite(d1, rider.id, 'spot-b', false);
    await setFavourite(d1, rider.id, 'spot-c', false); // the other user's: theirs stays
    expect(await favouritesOf(d1, rider.id)).toEqual(['spot-a']);
    expect(await favouritesOf(d1, other.id)).toEqual(['spot-c']);
  });
});
