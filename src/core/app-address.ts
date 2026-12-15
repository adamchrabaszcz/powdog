// powdog's own address (#257): one setting, `config/app.json`, that the collector and the menu bar read.
// The Worker needs none: it builds its links from the address it's opened on. Its route in
// `wrangler.jsonc` names the same host; a test checks the two agree.

import app from '../../config/app.json' with { type: 'json' };

/** The app's address, without a trailing slash: `https://powdog.app`. */
export const APP_URL: string = app.url.replace(/\/+$/, '');

/** The app's address, or `override` when one is given (the menu bar's `POWDOG_URL`). */
export const appUrl = (override?: string) => (override ? override.replace(/\/+$/, '') : APP_URL);

/** Where the collector sends its runs, or `override` when one is given (`INGEST_URL`). */
export const ingestUrl = (override?: string) => override || `${APP_URL}/api/ingest`;
