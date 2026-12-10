import { describe, expect, it } from 'vitest';
import { fakeD1 } from './fake-cloudflare.ts';
import { saveSettings, settingsOf, userFor } from './users.ts';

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
