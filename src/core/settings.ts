// A user's own settings (#224, ADR 0015): only what they changed, stored as JSON on their row; anything
// unset is the default. One check for both ways in: lenient for what's stored (a value that no longer
// passes is dropped, so it never breaks a view), strict for a change sent from the page (refused, naming
// the field, never its value). Plain TypeScript, no I/O.

/** Every setting a user can change; each is optional, unset meaning the default. */
export interface Settings {
  /** They hid Best's welcome card (#224). */
  welcomeHidden?: true;
}

/** Each setting's check: the shape, written once. */
const FIELDS: { [K in keyof Settings]-?: (value: unknown) => value is Settings[K] } = {
  welcomeHidden: (value): value is true => value === true,
};

const isField = (key: string): key is keyof Settings => Object.hasOwn(FIELDS, key);
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/** Settings from a stored value: junk, unknown keys and values that no longer pass are dropped; never throws. */
export function settingsFrom(raw: unknown): Settings {
  if (!isObject(raw)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) if (isField(key) && FIELDS[key](value)) out[key] = value;
  return out as Settings;
}

/**
 * A change sent from the page, checked strictly: one or more known settings with valid values, or an error
 * naming the first field that isn't (never its value).
 */
export function parseSettingsChange(body: unknown): Settings | { error: string } {
  if (!isObject(body)) return { error: 'send a JSON object of settings' };
  const keys = Object.keys(body);
  if (!keys.length) return { error: 'send at least one setting' };
  for (const key of keys) {
    if (!isField(key)) return { error: `unknown setting: ${key}` };
    if (!FIELDS[key](body[key])) return { error: `invalid value for ${key}` };
  }
  return body as Settings;
}

/** A checked change over the stored settings: the change wins. */
export const mergeSettings = (stored: Settings, change: Settings): Settings => ({ ...stored, ...change });
