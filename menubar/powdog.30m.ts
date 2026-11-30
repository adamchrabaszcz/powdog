#!/usr/bin/env -S PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin node --disable-warning=ExperimentalWarning
// <swiftbar.title>powdog</swiftbar.title>
// <swiftbar.desc>Best powder, splitboard and dog-tour picks from powdog.</swiftbar.desc>
// <swiftbar.hideRunInTerminal>true</swiftbar.hideRunInTerminal>
// <swiftbar.hideDisappear>true</swiftbar.hideDisappear>
//
// The SwiftBar plugin (#25): every 30 minutes, the signed-in owner's picks from the Worker, with the Access
// service token read from the macOS Keychain (never a file). Only reads and shows: no logic runs on the
// Mac (ADR 0002).

import { execFileSync } from 'node:child_process';
import type { LatestView } from '../src/core/serve.ts';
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
  if (res.status === 403) {
    // The Worker's own 403 is JSON; Access's (no policy lets the token in) isn't.
    const fromWorker = (await res.text()).includes('"error"');
    return fromWorker
      ? renderProblem('The token isn’t linked to a user', 'Link it once (README, menu bar).')
      : renderProblem('Access refused the token', 'Check the Service Auth policy on the Access app (README, menu bar).');
  }
  if (res.status === 503) return renderProblem('No run stored yet', 'The collector runs at 17 past 4, 10, 16 and 22 UTC.');
  if (!res.ok) return renderProblem(`powdog answered HTTP ${res.status}`, 'It tries again in 30 minutes.');
  return renderMenu((await res.json()) as LatestView, 'live', Date.now());
}

const id = keychain('client-id');
const secret = keychain('client-secret');
try {
  console.log(id && secret ? await fromWorker(id, secret) : renderProblem('No token yet', 'Set up the menu bar’s service token (README, menu bar).'));
} catch (e) {
  console.log(renderProblem('Something went wrong', e instanceof Error ? e.message : String(e)));
}
