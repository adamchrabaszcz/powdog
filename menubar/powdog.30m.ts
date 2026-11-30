#!/usr/bin/env -S PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin node --disable-warning=ExperimentalWarning
// <swiftbar.title>powdog</swiftbar.title>
// <swiftbar.desc>Best powder, splitboard and dog-tour picks from powdog.</swiftbar.desc>
// <swiftbar.hideRunInTerminal>true</swiftbar.hideRunInTerminal>
// <swiftbar.hideDisappear>true</swiftbar.hideDisappear>
//
// The SwiftBar plugin (#25): every 30 minutes, the signed-in owner's picks from the Worker, with the Access
// service token read from the macOS Keychain (never a file). Without a token in the Keychain, a local
// preview: the same core run on this Mac, no home base, marked as such in the menu.

import { execFileSync } from 'node:child_process';
import catalogue from '../config/spots.json' with { type: 'json' };
import { collect } from '../src/collector/collect.ts';
import { latestView, type LatestView } from '../src/core/serve.ts';
import type { Catalogue } from '../src/core/spots.ts';
import { renderMenu, renderProblem } from '../src/menubar/render.ts';

const URL_BASE = process.env.POWDOG_URL ?? 'https://app.powdog.workers.dev';
const KEYCHAIN_SERVICE = 'powdog-menubar';

/** A Keychain item's password, or null when there's none. */
function keychain(account: string): string | null {
  try {
    return execFileSync('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', account, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

async function fromWorker(id: string, secret: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(`${URL_BASE}/api/latest.json`, {
      headers: { 'CF-Access-Client-Id': id, 'CF-Access-Client-Secret': secret },
      redirect: 'manual', // Access answers a refused token with a redirect to its login page
    });
  } catch {
    return renderProblem('Offline: powdog can’t be reached', 'It tries again in 30 minutes.');
  }
  if (res.status >= 300 && res.status < 400) return renderProblem('Access refused the token', 'Expired or revoked? Create a new service token (README, menu bar).');
  if (res.status === 403) return renderProblem('The token isn’t linked to a user', 'Link it once (README, menu bar).');
  if (res.status === 503) return renderProblem('No run stored yet', 'The collector runs at 17 past 4, 10, 16 and 22 UTC.');
  if (!res.ok) return renderProblem(`powdog answered HTTP ${res.status}`, 'It tries again in 30 minutes.');
  return renderMenu((await res.json()) as LatestView, 'live', Date.now());
}

async function localPreview(): Promise<string> {
  const { spots } = catalogue as Catalogue;
  const now = new Date();
  const run = await collect(fetch, now, spots);
  const view = latestView(run, { now: now.getTime(), home: null, spots, top: 3 });
  return renderMenu(view, 'local preview, no token yet', now.getTime());
}

const id = keychain('client-id');
const secret = keychain('client-secret');
try {
  console.log(id && secret ? await fromWorker(id, secret) : await localPreview());
} catch (e) {
  console.log(renderProblem('Something went wrong', e instanceof Error ? e.message : String(e)));
}
