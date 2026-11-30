import { describe, expect, it } from 'vitest';
import { run } from '../core/store.fixture.ts';
import { withoutHistory } from '../core/store.ts';
import { fakeKV } from './fake-cloudflare.ts';
import { LATEST_KEY } from './store.ts';
import { ALERTED_KEY, watchRuns } from './watch.ts';

// The hourly cron (#77): one ntfy message per outage, to the owner's topic, never logged.

const RUN = '2026-11-30T04:17:00.000Z';
const after = (h: number) => Date.parse(RUN) + h * 3_600_000;
const TOPIC = 'test-topic-x7k2';

const setup = (opts: { ntfyStatus?: number } = {}) => {
  const kv = fakeKV();
  const sent: { url: string; title: string | null; body: string }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    // ntfy's JSON publishing: the topic, title and message are in the body.
    const { topic, title, message } = JSON.parse(init.body as string) as { topic: string; title: string; message: string };
    sent.push({ url: `${url}/${topic}`, title, body: message });
    return new Response('{}', { status: opts.ntfyStatus ?? 200 });
  }) as unknown as typeof fetch;
  const storeRun = (runAt: string) => kv.put(LATEST_KEY, JSON.stringify(withoutHistory(run(runAt))));
  return { kv, sent, fetchFn, storeRun };
};

describe('watchRuns', () => {
  it('stays quiet while runs arrive, writing nothing', async () => {
    const { kv, sent, fetchFn, storeRun } = setup();
    await storeRun(RUN);
    expect(await watchRuns(kv, TOPIC, after(2), fetchFn)).toBe('quiet');
    expect(sent).toEqual([]);
    expect(kv.data.has(ALERTED_KEY)).toBe(false);
  });

  it('alerts the owner’s topic once per outage, not every hour', async () => {
    const { kv, sent, fetchFn, storeRun } = setup();
    await storeRun(RUN);
    expect(await watchRuns(kv, TOPIC, after(9), fetchFn)).toBe('alerted');
    for (const h of [10, 11, 30]) expect(await watchRuns(kv, TOPIC, after(h), fetchFn)).toBe('quiet');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ url: `https://ntfy.sh/${TOPIC}`, title: 'powdog: no new run for 9 h' });
  });

  it('alerts again for a new outage after runs came back', async () => {
    const { kv, sent, fetchFn, storeRun } = setup();
    await storeRun(RUN);
    await watchRuns(kv, TOPIC, after(9), fetchFn);
    await storeRun('2026-11-30T16:17:00.000Z'); // the collector is back…
    expect(await watchRuns(kv, TOPIC, after(13), fetchFn)).toBe('quiet');
    expect(await watchRuns(kv, TOPIC, after(21), fetchFn)).toBe('alerted'); // …and stops again
    expect(sent).toHaveLength(2);
  });

  it('says nothing when no run has been stored yet', async () => {
    const { kv, sent, fetchFn } = setup();
    expect(await watchRuns(kv, TOPIC, after(100), fetchFn)).toBe('quiet');
    expect(sent).toEqual([]);
  });

  it('without a topic, sends nothing and remembers nothing, so it alerts once the topic is set', async () => {
    const { kv, sent, fetchFn, storeRun } = setup();
    await storeRun(RUN);
    expect(await watchRuns(kv, undefined, after(9), fetchFn)).toBe('no-topic');
    expect(kv.data.has(ALERTED_KEY)).toBe(false);
    expect(await watchRuns(kv, TOPIC, after(10), fetchFn)).toBe('alerted');
    expect(sent).toHaveLength(1);
  });

  it('when ntfy refuses, fails without the topic in the error, and tries again next hour', async () => {
    const { kv, fetchFn, storeRun } = setup({ ntfyStatus: 429 });
    await storeRun(RUN);
    const err = await watchRuns(kv, TOPIC, after(9), fetchFn).catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe('ntfy: HTTP 429');
    expect(kv.data.has(ALERTED_KEY)).toBe(false);
  });
});
