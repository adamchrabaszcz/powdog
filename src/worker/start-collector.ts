// Starting the collector (#87, ADR 0013): the hourly cron asks GitHub to run the collect workflow at the
// collect hours (rule in core `collect-schedule.ts`). GitHub never fired the workflow's own schedule.

import { collectDue } from '../core/collect-schedule.ts';

export const GITHUB_API = 'https://api.github.com';
export const COLLECT_WORKFLOW = 'collect.yml';

export interface Dispatch {
  /** `owner/name`, a var in wrangler.jsonc, so a fork points it at itself. */
  repo: string;
  /** A fine-grained token for that repository only, Actions read and write; a Worker secret. */
  token: string;
  workflow?: string;
  ref?: string;
}

/**
 * Asks GitHub to start one collect run. Throws when GitHub refuses it (a revoked or expired token, the
 * workflow turned off), without the token in the message; the run's result arrives later at /api/ingest.
 */
export async function dispatchCollect(fetchFn: typeof fetch, d: Dispatch): Promise<void> {
  const res = await fetchFn(`${GITHUB_API}/repos/${d.repo}/actions/workflows/${d.workflow ?? COLLECT_WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${d.token}`,
      'content-type': 'application/json',
      // GitHub refuses requests without one.
      'user-agent': 'powdog-worker',
      'x-github-api-version': '2022-11-28',
    },
    body: JSON.stringify({ ref: d.ref ?? 'main' }),
  });
  if (!res.ok) throw new Error(`GitHub dispatch: HTTP ${res.status}`);
}

export type StartResult = 'not-due' | 'started' | 'no-token' | 'failed';

/**
 * Starts the collector when `now` is in a collect hour. A missing token or a refused start is logged,
 * never thrown: the missed-run watch in the same cron still runs, and alerts after 8 h without a run.
 */
export async function startCollector(fetchFn: typeof fetch, repo: string | undefined, token: string | undefined, now: number): Promise<StartResult> {
  if (!collectDue(now)) return 'not-due';
  if (!repo || !token) {
    console.warn('collect hour, but COLLECT_REPO or GITHUB_DISPATCH_TOKEN isn’t set');
    return 'no-token';
  }
  try {
    await dispatchCollect(fetchFn, { repo, token });
    return 'started';
  } catch (e) {
    console.warn(`collector not started: ${e instanceof Error ? e.message : String(e)}`);
    return 'failed';
  }
}
