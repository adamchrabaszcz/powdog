import { describe, expect, it } from 'vitest';
import type { Mode, Ranking, Score } from '../core/scoring/index.ts';
import type { LatestRun } from '../core/store.ts';
import { avalancheSentKey, planAheadSentKey, sendAvalancheAlerts, sendPickAlerts, sendPlanAheadAlerts, sendSnowAlerts, sentKey, snowSentKey } from './alerts.ts';
import { fakeD1, fakeKV } from './fake-cloudflare.ts';
import { pendingKey } from './notifications.ts';

// Pick alerts after a stored run (#83): each user with a topic, once per alert, one user's failure
// not stopping the others. Topics are made up.

const NOW = Date.parse('2026-12-03T09:00:00Z');
const score = (spotId: string, value: number, mode: Mode): Score => ({
  spotId,
  date: '2026-12-05',
  mode,
  score: value,
  excluded: false,
  scoreIfAllowed: null,
  failedRules: 0,
  facts: 0,
  notes: 1,
  confidence: 'high',
  confidenceWhy: null,
  avalancheLevel: 'unknown',
  reasons: ['avalanche level not available: check the bulletin before going'],
});
const run = (dogScore = 74): LatestRun => ({
  runAt: '2026-12-03T04:17:00.000Z',
  ranking: { lift: {}, splitboard: {}, dog: { '2026-12-05': [score('czarna-gora', dogScore, 'dog')] } } as unknown as Ranking,
  spotNames: { 'czarna-gora': 'Czarna Góra' },
  problems: [],
});

const setup = (failTopic?: string) => {
  const { d1, sqlite } = fakeD1();
  const kv = fakeKV();
  const addUser = (id: string, topic: string | null) =>
    sqlite.prepare("INSERT INTO users (id, email, ntfy_topic, created_at) VALUES (?, ?, ?, '2026-12-01T00:00:00Z')").run(id, `${id}@example.com`, topic);
  const sent: { url: string; title: string | null }[] = [];
  // ntfy's JSON publishing: the topic is in the body; recorded as the topic's own address for reading.
  const fetchFn = (async (url: string, init: RequestInit) => {
    const { topic, title } = JSON.parse(init.body as string) as { topic: string; title: string };
    sent.push({ url: `${url}/${topic}`, title });
    return new Response('{}', { status: topic === failTopic ? 500 : 200 });
  }) as unknown as typeof fetch;
  return { d1, kv, addUser, sent, fetchFn };
};

describe('sendPickAlerts', () => {
  it('sends each user with a topic their alert once, and nobody without a topic', async () => {
    const { d1, kv, addUser, sent, fetchFn } = setup();
    addUser('u1', 'topic-one');
    addUser('u2', null);
    expect(await sendPickAlerts(d1, kv, run(), NOW, fetchFn)).toBe(1);
    expect(sent).toEqual([{ url: 'https://ntfy.sh/topic-one', title: '🐕 Sat 5 Dec: Czarna Góra 74' }]);
    expect(JSON.parse(kv.data.get(sentKey('u1'))!)).toEqual({ 'dog:2026-12-05:czarna-gora': '2026-12-05' });
    // The next run with the same pick: nothing new.
    expect(await sendPickAlerts(d1, kv, run(76), NOW, fetchFn)).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('sends nothing below the bar and writes nothing to KV', async () => {
    const { d1, kv, addUser, sent, fetchFn } = setup();
    addUser('u1', 'topic-one');
    expect(await sendPickAlerts(d1, kv, run(60), NOW, fetchFn)).toBe(0);
    expect(sent).toEqual([]);
    expect(kv.data.size).toBe(0);
  });

  it('one user’s failed send doesn’t stop the others, and isn’t remembered as sent', async () => {
    const { d1, kv, addUser, sent, fetchFn } = setup('topic-bad');
    addUser('u1', 'topic-bad');
    addUser('u2', 'topic-good');
    expect(await sendPickAlerts(d1, kv, run(), NOW, fetchFn)).toBe(1);
    expect(sent.map((s) => s.url)).toEqual(['https://ntfy.sh/topic-bad', 'https://ntfy.sh/topic-good']);
    expect(JSON.parse(kv.data.get(sentKey('u1'))!)).toEqual({}); // tried again next run
    expect(Object.keys(JSON.parse(kv.data.get(sentKey('u2'))!))).toEqual(['dog:2026-12-05:czarna-gora']);
  });

  it('forgets alerts for days that have passed', async () => {
    const { d1, kv, addUser, fetchFn } = setup();
    addUser('u1', 'topic-one');
    await kv.put(sentKey('u1'), JSON.stringify({ 'dog:2026-11-28:old': '2026-11-28' }));
    await sendPickAlerts(d1, kv, run(), NOW, fetchFn);
    expect(Object.keys(JSON.parse(kv.data.get(sentKey('u1'))!))).toEqual(['dog:2026-12-05:czarna-gora']);
  });
});

describe('sendAvalancheAlerts (#187)', () => {
  // A lift pick today at a level, from a bulletin valid until 17:00 local.
  const risky = (level: number): LatestRun => ({
    ...run(),
    ranking: { lift: { '2026-12-03': [{ ...score('czarna-gora', 74, 'lift'), date: '2026-12-03', avalancheLevel: level, reasons: [`avalanche danger ${level}`] }] }, splitboard: {}, dog: {}, piste: {} } as Ranking,
    avalanche: { 'czarna-gora': { '2026-12-03': { level, from: '2026-12-02T16:00:00Z', until: '2026-12-03T16:00:00Z', problems: [] } } },
  });

  it('tells each user once per rise, remembered per spot', async () => {
    const { d1, kv, addUser, sent, fetchFn } = setup();
    addUser('u1', 'topic-one');
    expect(await sendAvalancheAlerts(d1, kv, risky(3), NOW, fetchFn)).toBe(1);
    expect(sent).toEqual([{ url: 'https://ntfy.sh/topic-one', title: '⚠ Czarna Góra: danger 3 Thu' }]);
    expect(JSON.parse(kv.data.get(avalancheSentKey('u1'))!)).toEqual({ 'czarna-gora': 3 });
    expect(await sendAvalancheAlerts(d1, kv, risky(3), NOW, fetchFn)).toBe(0);
    expect(await sendAvalancheAlerts(d1, kv, risky(4), NOW, fetchFn)).toBe(1);
    expect(JSON.parse(kv.data.get(avalancheSentKey('u1'))!)).toEqual({ 'czarna-gora': 4 });
  });

  it('writes nothing to KV when nothing changes, and forgets a spot below the bar', async () => {
    const { d1, kv, addUser, sent, fetchFn } = setup();
    addUser('u1', 'topic-one');
    expect(await sendAvalancheAlerts(d1, kv, risky(2), NOW, fetchFn)).toBe(0);
    expect(kv.data.size).toBe(0);
    await kv.put(avalancheSentKey('u1'), JSON.stringify({ 'czarna-gora': 3 }));
    await sendAvalancheAlerts(d1, kv, risky(2), NOW, fetchFn);
    expect(JSON.parse(kv.data.get(avalancheSentKey('u1'))!)).toEqual({});
    expect(sent).toEqual([]);
  });

  it('one user’s failed send doesn’t stop the others, and isn’t remembered as sent', async () => {
    const { d1, kv, addUser, fetchFn } = setup('topic-bad');
    addUser('u1', 'topic-bad');
    addUser('u2', 'topic-good');
    expect(await sendAvalancheAlerts(d1, kv, risky(3), NOW, fetchFn)).toBe(1);
    expect(JSON.parse(kv.data.get(avalancheSentKey('u1'))!)).toEqual({}); // tried again next run
    expect(JSON.parse(kv.data.get(avalancheSentKey('u2'))!)).toEqual({ 'czarna-gora': 3 });
  });
});

describe('sendSnowAlerts', () => {
  const snowy = (cm: number): LatestRun => ({
    ...run(),
    snow: { 'czarna-gora': { '2026-12-03': { cm, byModel: {} }, '2026-12-04': { cm, byModel: {} } } },
  });

  it('tells each user with a topic about a big snowfall in a range once, remembered per range', async () => {
    const { d1, kv, addUser, sent, fetchFn } = setup();
    addUser('u1', 'topic-one');
    expect(await sendSnowAlerts(d1, kv, snowy(10), NOW, fetchFn)).toBe(1);
    expect(sent).toEqual([{ url: 'https://ntfy.sh/topic-one', title: '❄️ Masyw Śnieżnika: about 20 cm Thu–Fri+' }]);
    expect(JSON.parse(kv.data.get(snowSentKey('u1'))!)).toEqual({ 'Masyw Śnieżnika': { cm: 20, until: '2026-12-04', updated: false } });
    expect(await sendSnowAlerts(d1, kv, snowy(11), NOW, fetchFn)).toBe(0);
  });

  it('remembers a storm going on past the end told, with nothing to send', async () => {
    const { d1, kv, addUser, sent, fetchFn } = setup();
    addUser('u1', 'topic-one');
    await kv.put(snowSentKey('u1'), JSON.stringify({ 'Masyw Śnieżnika': { cm: 20, until: '2026-12-03', updated: false } }));
    const going: LatestRun = { ...run(), snow: { 'czarna-gora': { '2026-12-04': { cm: 10, byModel: {} }, '2026-12-05': { cm: 10, byModel: {} } } } };
    expect(await sendSnowAlerts(d1, kv, going, NOW, fetchFn)).toBe(0);
    expect(sent).toEqual([]);
    expect(JSON.parse(kv.data.get(snowSentKey('u1'))!)).toEqual({ 'Masyw Śnieżnika': { cm: 20, until: '2026-12-05', updated: false } });
  });

  it('sends nothing for a small snowfall or a run without a snowfall summary', async () => {
    const { d1, kv, addUser, sent, fetchFn } = setup();
    addUser('u1', 'topic-one');
    expect(await sendSnowAlerts(d1, kv, snowy(5), NOW, fetchFn)).toBe(0);
    expect(await sendSnowAlerts(d1, kv, run(), NOW, fetchFn)).toBe(0);
    expect(sent).toEqual([]);
    expect(kv.data.size).toBe(0);
  });
});

describe('a user still connecting the ntfy app (#172)', () => {
  it('gets no pick or snowfall alert: their topic waits in KV, not on their user, until they confirm', async () => {
    const { d1, kv, addUser, sent, fetchFn } = setup();
    addUser('u1', null);
    await kv.put(pendingKey('u1'), 'powdog-pendingtopicnotreal000', { expirationTtl: 60 });
    addUser('u2', 'topic-two'); // confirmed: gets both
    const snowy: LatestRun = { ...run(), snow: { 'czarna-gora': { '2026-12-03': { cm: 10, byModel: {} }, '2026-12-04': { cm: 10, byModel: {} } } } };
    expect(await sendPickAlerts(d1, kv, snowy, NOW, fetchFn)).toBe(1);
    expect(await sendSnowAlerts(d1, kv, snowy, NOW, fetchFn)).toBe(1);
    expect(sent.map((s) => s.url)).toEqual(['https://ntfy.sh/topic-two', 'https://ntfy.sh/topic-two']);
  });
});

describe('sendPlanAheadAlerts (#146)', () => {
  const window = { range: 'Masyw Śnieżnika', spotId: 'czarna-gora', from: '2026-12-08', until: '2026-12-09', chancePct: 65, lo: 10, hi: 35, runs: 51 };
  const ahead = (chancePct = 65, at = run().runAt): LatestRun => ({ ...run(), planAhead: { at, windows: [{ ...window, chancePct }] } });

  it('tells each user with a topic once, remembered per range', async () => {
    const { d1, kv, addUser, sent, fetchFn } = setup();
    addUser('u1', 'topic-one');
    addUser('u2', null);
    expect(await sendPlanAheadAlerts(d1, kv, ahead(), NOW, fetchFn)).toBe(1);
    expect(sent).toEqual([{ url: 'https://ntfy.sh/topic-one', title: '📅 Masyw Śnieżnika: 65% of 20+ cm Tue–Wed' }]);
    expect(JSON.parse(kv.data.get(planAheadSentKey('u1'))!)).toEqual({ 'Masyw Śnieżnika': { until: '2026-12-09', chancePct: 65, again: false } });
    expect(await sendPlanAheadAlerts(d1, kv, ahead(70), NOW, fetchFn)).toBe(0);
  });

  it('sends nothing from a plan ahead carried to a later run, or below the bar', async () => {
    const { d1, kv, addUser, sent, fetchFn } = setup();
    addUser('u1', 'topic-one');
    expect(await sendPlanAheadAlerts(d1, kv, ahead(90, '2026-12-02T10:07:00.000Z'), NOW, fetchFn)).toBe(0);
    expect(await sendPlanAheadAlerts(d1, kv, ahead(55), NOW, fetchFn)).toBe(0);
    expect(await sendPlanAheadAlerts(d1, kv, run(), NOW, fetchFn)).toBe(0);
    expect(sent).toEqual([]);
    expect(kv.data.size).toBe(0);
  });

  it('one user’s failed send doesn’t stop the others, and isn’t remembered as sent', async () => {
    const { d1, kv, addUser, sent, fetchFn } = setup('topic-bad');
    addUser('u1', 'topic-bad');
    addUser('u2', 'topic-good');
    expect(await sendPlanAheadAlerts(d1, kv, ahead(), NOW, fetchFn)).toBe(1);
    expect(sent.map((s) => s.url)).toEqual(['https://ntfy.sh/topic-bad', 'https://ntfy.sh/topic-good']);
    expect(JSON.parse(kv.data.get(planAheadSentKey('u1'))!)).toEqual({});
    expect(Object.keys(JSON.parse(kv.data.get(planAheadSentKey('u2'))!))).toEqual(['Masyw Śnieżnika']);
  });
});
