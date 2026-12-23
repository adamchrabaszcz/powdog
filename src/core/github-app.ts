// The GitHub App `powdog-suggest` (#274, ADR 0023), as plain data: the claims of the JWT it signs in with, the
// token it asks for (issues write, this repository only) and the issue it files. No I/O and no crypto: the
// Worker signs, calls GitHub and reads the answers.

import { SPOT_REQUEST_LABEL } from './spot-request-issue.ts';

/** How the App's JWT is timed: issued a minute back for GitHub's clock, valid at most 9 min from now (GitHub's limit is 10). */
export interface AppJwtSettings {
  backdateS: number;
  lifetimeS: number;
}

export const DEFAULT_APP_JWT: AppJwtSettings = { backdateS: 60, lifetimeS: 9 * 60 };

/** The JWT's claims: `iat` and `exp` in seconds, `iss` the App's id. */
export function appJwtClaims(appId: string, now: number, s: AppJwtSettings = DEFAULT_APP_JWT): { iat: number; exp: number; iss: string } {
  const seconds = Math.floor(now / 1000);
  return { iat: seconds - s.backdateS, exp: seconds + s.lifetimeS, iss: appId };
}

/** A repository as `owner/name` splits, or null for anything else. */
export interface Repo {
  owner: string;
  name: string;
}

export function repoOf(raw: string | undefined): Repo | null {
  const m = raw?.trim().match(/^([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  return m ? { owner: m[1]!, name: m[2]! } : null;
}

/** The installation token's request: issues write and this one repository, nothing the App could do besides. */
export const tokenRequest = (repo: Repo) => ({ permissions: { issues: 'write' }, repositories: [repo.name] });

/** The issue's request: its title, body and the label that starts the spot-check bot. */
export const issueRequest = (title: string, body: string) => ({ title, body, labels: [SPOT_REQUEST_LABEL] });

/** Adding the label to a filed issue, when GitHub dropped it from the issue's request. */
export const labelRequest = () => ({ labels: [SPOT_REQUEST_LABEL] });

/** Whether GitHub's answer for a new issue (`labels`, each `{name}`) carries the label that starts the bot. */
export function hasRequestLabel(answer: unknown): boolean {
  const labels = (answer as { labels?: unknown } | null)?.labels;
  return Array.isArray(labels) && labels.some((l: unknown) => (l as { name?: unknown } | null)?.name === SPOT_REQUEST_LABEL);
}

/** An issue's page. */
export const issueUrl = (repo: Repo, issue: number) => `https://github.com/${repo.owner}/${repo.name}/issues/${issue}`;
