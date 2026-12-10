import { describe, expect, it } from 'vitest';
import { mergeSettings, parseSettingsChange, settingsFrom } from './settings.ts';

// A user's own settings (#224, ADR 0015): lenient when read back, strict when changed.

describe('settingsFrom', () => {
  it('keeps a hidden welcome card', () => {
    expect(settingsFrom({ welcomeHidden: true })).toEqual({ welcomeHidden: true });
  });

  it.each([null, undefined, 'junk', 42, [], [{ welcomeHidden: true }], {}])('reads %j as all defaults', (raw) => {
    expect(settingsFrom(raw)).toEqual({});
  });

  it('drops unknown keys and values that no longer pass, keeping the rest', () => {
    expect(settingsFrom({ welcomeHidden: 'yes', theme: 'dark' })).toEqual({});
    expect(settingsFrom({ welcomeHidden: false })).toEqual({});
    expect(settingsFrom({ welcomeHidden: true, theme: 'dark' })).toEqual({ welcomeHidden: true });
    // Nothing inherited counts as a setting.
    expect(settingsFrom(Object.create({ welcomeHidden: true }))).toEqual({});
  });
});

describe('parseSettingsChange', () => {
  it('takes a known setting with a valid value', () => {
    expect(parseSettingsChange({ welcomeHidden: true })).toEqual({ welcomeHidden: true });
  });

  it('refuses an empty change, or anything that isn’t an object', () => {
    expect(parseSettingsChange({})).toEqual({ error: 'send at least one setting' });
    for (const body of [null, 'welcomeHidden', true, [], [{ welcomeHidden: true }]]) expect(parseSettingsChange(body)).toEqual({ error: 'send a JSON object of settings' });
  });

  it('refuses an unknown setting or an invalid value, naming the field, never the value', () => {
    expect(parseSettingsChange({ theme: 'dark' })).toEqual({ error: 'unknown setting: theme' });
    expect(parseSettingsChange({ welcomeHidden: true, theme: 'dark' })).toEqual({ error: 'unknown setting: theme' });
    const invalid = parseSettingsChange({ welcomeHidden: 'secret-value-x9' });
    expect(invalid).toEqual({ error: 'invalid value for welcomeHidden' });
    expect(JSON.stringify(invalid)).not.toContain('secret-value-x9');
    expect(parseSettingsChange({ welcomeHidden: false })).toEqual({ error: 'invalid value for welcomeHidden' });
  });
});

describe('mergeSettings', () => {
  it('lays a change over what is stored', () => {
    expect(mergeSettings({}, { welcomeHidden: true })).toEqual({ welcomeHidden: true });
    expect(mergeSettings({ welcomeHidden: true }, { welcomeHidden: true })).toEqual({ welcomeHidden: true });
  });
});
