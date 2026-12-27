import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import app from '../../config/app.json' with { type: 'json' };
import { APP_URL, appUrl, ingestUrl } from '../core/app-address.ts';

// The app's own address in one setting (#257): config/app.json. Here, not in src/core, as it reads the
// repository's files (ADR 0010).

const ROOT = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, ROOT), 'utf8');

describe('the app’s address (#257)', () => {
  it('is the Worker’s custom domain: the route in wrangler.jsonc names the host in config/app.json', () => {
    const host = new URL(app.url).host;
    expect(host).toBe('powdog.app');
    const routes = [...read('wrangler.jsonc').matchAll(/\{\s*"pattern":\s*"([^"]+)",\s*"custom_domain":\s*true\s*\}/g)].map((m) => m[1]);
    expect(routes).toEqual([host]);
  });

  it('is on the Worker’s own account: the Access group’s ACCESS_ACCOUNT_ID is account_id (#270)', () => {
    const config = read('wrangler.jsonc');
    const account = config.match(/"account_id":\s*"([^"]+)"/)?.[1];
    expect(account).toMatch(/^[0-9a-f]{32}$/);
    expect(config.match(/"ACCESS_ACCOUNT_ID":\s*"([^"]+)"/)?.[1]).toBe(account);
  });

  it('hands out the tours files only through the Worker, after the sign-in, from the R2 bucket (#353)', () => {
    const config = read('wrangler.jsonc');
    expect(config).toMatch(/"assets":\s*\{[^}]*"binding":\s*"ASSETS"/);
    // No served file at /app/tours/ (docs/.assetsignore, checked with the brand files), so nothing needs the Worker first.
    expect(config).not.toMatch(/run_worker_first/);
    expect(config).toMatch(/"r2_buckets":\s*\[\{\s*"binding":\s*"TOURS",\s*"bucket_name":\s*"powdog-tours"\s*\}\]/);
  });

  it('is where the collector sends its runs and the menu bar reads, unless overridden', () => {
    expect(APP_URL).toBe('https://powdog.app');
    expect(ingestUrl()).toBe('https://powdog.app/api/ingest');
    expect(ingestUrl('https://example.com/api/ingest')).toBe('https://example.com/api/ingest');
    expect(appUrl()).toBe('https://powdog.app');
    expect(appUrl('https://example.com/')).toBe('https://example.com');
    expect(read('menubar/powdog.30m.ts')).toContain('appUrl(process.env.POWDOG_URL)');
  });

  it('isn’t written anywhere else: no workers.dev address or INGEST_URL left in the workflow or the menu bar', () => {
    for (const f of ['.github/workflows/collect.yml', 'menubar/powdog.30m.ts']) {
      expect(read(f)).not.toMatch(/workers\.dev|INGEST_URL:/);
    }
  });
});
