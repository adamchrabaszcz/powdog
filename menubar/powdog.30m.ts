#!/usr/bin/env -S PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin node --disable-warning=ExperimentalWarning
// <xbar.title>powdog</xbar.title>
// <xbar.desc>Where and when the best snow is: powder, splitboard and dog-tour picks from free forecasts, with how sure each one is.</xbar.desc>
// <xbar.author>Adam Chrabaszcz</xbar.author>
// <xbar.author.github>adamchrabaszcz</xbar.author.github>
// <xbar.image>https://raw.githubusercontent.com/adamchrabaszcz/powdog/main/docs/brand/logo-colour.png?v=acdabb60</xbar.image>
// <xbar.dependencies>node (24),powdog Worker,Cloudflare Access service token in the Keychain</xbar.dependencies>
// <xbar.abouturl>https://github.com/adamchrabaszcz/powdog/blob/main/docs/menubar.md</xbar.abouturl>
// <swiftbar.hideRunInTerminal>true</swiftbar.hideRunInTerminal>
// <swiftbar.hideDisappear>true</swiftbar.hideDisappear>
//
// The xbar lines fill SwiftBar's About window (#96); the logo is linked from main, as it isn't under the
// code's licence. No version: a comment can't follow the releases, and a written one would drift.
// The logo's address ends in the first 8 characters of the PNG's SHA-256 (#110): SwiftBar never
// revalidates a cached image, so a new picture needs a new address. A test checks it matches the file.
//
// The SwiftBar plugin (#25): every 30 minutes, the signed-in owner's picks from the Worker, with the Access
// service token read from the macOS Keychain (never a file). Only reads and shows: no logic runs on the
// Mac (ADR 0002).

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { appUrl } from '../src/core/app-address.ts';
import type { LatestView } from '../src/core/serve.ts';
import { renderMenu as menu, renderProblem as problem } from '../src/menubar/render.ts';

// The app's own address (config/app.json, #257) unless POWDOG_URL names another.
const URL_BASE = appUrl(process.env.POWDOG_URL);
const KEYCHAIN_SERVICE = 'powdog-menubar';

/**
 * The icon for the menu bar's look (#94): colour on a light menu bar, white with blue goggles on a dark
 * one. SwiftBar says which in OS_APPEARANCE. Read from docs/brand at run time (the logo isn't under the
 * code's licence); missing, the title is text only.
 */
function icon(): string | null {
  const look = process.env.OS_APPEARANCE === 'Dark' ? 'dark' : 'light';
  try {
    return readFileSync(new URL(`../docs/brand/menubar-${look}.png`, import.meta.url)).toString('base64');
  } catch {
    return null;
  }
}
const ICON = icon();
const renderMenu = (v: LatestView, source: string, now: number) => menu(v, source, now, ICON);
const renderProblem = (reason: string, hint: string) => problem(reason, hint, ICON);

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
  if (res.status >= 300 && res.status < 400) return renderProblem('Access refused the token', 'Expired or revoked? Create a new service token (docs/menubar.md).');
  if (res.status === 403) {
    // The Worker's own 403 is JSON; Access's (no policy lets the token in) isn't.
    const fromWorker = (await res.text()).includes('"error"');
    return fromWorker
      ? renderProblem('The token isn’t linked to a user', 'Link it once (docs/menubar.md).')
      : renderProblem('Access refused the token', 'Check the Service Auth policy on the Access app (docs/menubar.md).');
  }
  if (res.status === 503) return renderProblem('No run stored yet', 'The collector runs at 7 past 4, 10, 16 and 22 UTC.');
  if (!res.ok) return renderProblem(`powdog answered HTTP ${res.status}`, 'It tries again in 30 minutes.');
  return renderMenu((await res.json()) as LatestView, 'live', Date.now());
}

const id = keychain('client-id');
const secret = keychain('client-secret');
try {
  console.log(id && secret ? await fromWorker(id, secret) : renderProblem('No token yet', 'Set up the menu bar’s service token (docs/menubar.md).'));
} catch (e) {
  console.log(renderProblem('Something went wrong', e instanceof Error ? e.message : String(e)));
}
