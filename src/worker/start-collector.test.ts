import { describe, expect, it, vi } from 'vitest';
import { dispatchCollect, startCollector } from './start-collector.ts';

// The hourly cron starts the collect workflow through GitHub's API at the collect hours (#87, ADR 0013).

const REPO = 'example-owner/powdog';
const TOKEN = 'test-token-not-real';
const DUE = Date.parse('2026-12-01T10:07:00Z');
const NOT_DUE = Date.parse('2026-12-01T11:07:00Z');

const fakeGitHub = (status = 204) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  return { calls, fetchFn };
};

describe('dispatchCollect', () => {
  it('asks GitHub to run collect.yml on main, with the token and the headers GitHub needs', async () => {
    const { calls, fetchFn } = fakeGitHub();
    await dispatchCollect(fetchFn, { repo: REPO, token: TOKEN });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://api.github.com/repos/example-owner/powdog/actions/workflows/collect.yml/dispatches');
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, 'user-agent': 'powdog-worker' });
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({ ref: 'main' });
  });

  it('throws when GitHub refuses, without the token in the message', async () => {
    const err = await dispatchCollect(fakeGitHub(401).fetchFn, { repo: REPO, token: TOKEN }).catch((e: Error) => e);
    expect((err as Error).message).toBe('GitHub dispatch: HTTP 401');
  });
});

describe('startCollector', () => {
  it('starts one run in a collect hour', async () => {
    const { calls, fetchFn } = fakeGitHub();
    expect(await startCollector(fetchFn, REPO, TOKEN, DUE)).toBe('started');
    expect(calls).toHaveLength(1);
  });

  it('calls nothing outside the collect hours', async () => {
    const { calls, fetchFn } = fakeGitHub();
    expect(await startCollector(fetchFn, REPO, TOKEN, NOT_DUE)).toBe('not-due');
    expect(calls).toEqual([]);
  });

  it('without the repo or the token, calls nothing and says so in the log', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { calls, fetchFn } = fakeGitHub();
    expect(await startCollector(fetchFn, REPO, undefined, DUE)).toBe('no-token');
    expect(await startCollector(fetchFn, undefined, TOKEN, DUE)).toBe('no-token');
    expect(calls).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('a refused start is logged without the token, never thrown', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await startCollector(fakeGitHub(403).fetchFn, REPO, TOKEN, DUE)).toBe('failed');
    expect(warn).toHaveBeenCalledWith('collector not started: GitHub dispatch: HTTP 403');
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN);
    warn.mockRestore();
  });
});
