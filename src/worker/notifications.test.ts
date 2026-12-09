import { describe, expect, it, vi } from 'vitest';
import { fakeD1, fakeKV } from './fake-cloudflare.ts';
import { PENDING_TTL_SECONDS, newTopic, notificationStep, notificationsOf, parseStep, pendingKey } from './notifications.ts';

// A user's notifications (#172): off, connecting with a topic waiting in KV, on with it in D1. Topics are
// made up or made by the code.

const TOPIC = /^powdog-[a-z0-9]{24}$/;

const setup = (ntfyStatus = 200) => {
  const { d1, sqlite } = fakeD1();
  const kv = fakeKV();
  sqlite.prepare("INSERT INTO users (id, email, created_at) VALUES ('u1', 'rider@example.com', '2026-12-01T00:00:00Z')").run();
  const sent: { topic: string; title: string; message: string; priority: number }[] = [];
  const fetchFn = (async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(init.body as string));
    return new Response('{}', { status: ntfyStatus });
  }) as unknown as typeof fetch;
  const column = () => (sqlite.prepare("SELECT ntfy_topic FROM users WHERE id = 'u1'").get() as { ntfy_topic: string | null }).ntfy_topic;
  const setColumn = (topic: string | null) => sqlite.prepare("UPDATE users SET ntfy_topic = ? WHERE id = 'u1'").run(topic);
  const step = (s: 'start' | 'test' | 'confirm' | 'off') => notificationStep(d1, kv, 'u1', s, fetchFn);
  const state = () => notificationsOf(d1, kv, 'u1');
  return { kv, sent, column, setColumn, step, state };
};

describe('newTopic', () => {
  it('is "powdog-" and 24 random letters and digits, 31 characters, a new one each time', () => {
    const topics = Array.from({ length: 50 }, () => newTopic());
    for (const t of topics) {
      expect(t).toMatch(TOPIC);
      expect(t).toHaveLength(31);
    }
    expect(new Set(topics).size).toBe(50);
  });

  it('throws away bytes from 252 up, so each character is equally likely', () => {
    // 252–255 would favour "a"–"d"; 251 is the last character, "9". The four thrown away are made up by the next draw.
    const draws = [[255, 254, 253, 252, ...Array<number>(19).fill(0), 251], Array<number>(24).fill(0)];
    const spy = vi.spyOn(crypto, 'getRandomValues').mockImplementation(((a: Uint8Array) => {
      a.set(draws.shift()!);
      return a;
    }) as typeof crypto.getRandomValues);
    expect(newTopic()).toBe(`powdog-${'a'.repeat(19)}9aaaa`);
    spy.mockRestore();
  });
});

describe('parseStep', () => {
  it('takes the four steps and nothing else', () => {
    for (const step of ['start', 'test', 'confirm', 'off']) expect(parseStep({ step })).toBe(step);
    for (const body of [null, 'start', {}, { step: 'on' }, { step: 1 }, { step: 'START' }]) expect(parseStep(body)).toBeNull();
  });
});

describe('notificationStep', () => {
  it('start: a new topic waits in KV for a week, the test message goes to it, the alerts don’t yet', async () => {
    const { kv, sent, column, step, state } = setup();
    expect(await state()).toEqual({ state: 'off' });
    expect(await step('start')).toEqual({ status: 200, body: { state: 'connecting', testSent: true } });
    const topic = kv.data.get(pendingKey('u1'))!;
    expect(topic).toMatch(TOPIC);
    expect(kv.ttls.get(pendingKey('u1'))).toBe(PENDING_TTL_SECONDS);
    expect(PENDING_TTL_SECONDS).toBe(7 * 24 * 3600);
    expect(sent).toEqual([{ topic, title: 'powdog', message: 'Notifications are on: this is a test.', priority: 3 }]);
    expect(column()).toBeNull();
    expect(await state()).toEqual({ state: 'connecting', topic });
  });

  it('start again while connecting: the same topic, a new test', async () => {
    const { kv, sent, step } = setup();
    await step('start');
    const topic = kv.data.get(pendingKey('u1'));
    await step('start');
    expect(kv.data.get(pendingKey('u1'))).toBe(topic);
    expect(sent.map((s) => s.topic)).toEqual([topic, topic]);
  });

  it('start when on is only a test, to the topic set: the owner’s hand-set one counts as on', async () => {
    const { kv, sent, setColumn, step, state } = setup();
    setColumn('owner-topic-x7k2');
    expect(await state()).toEqual({ state: 'on', topic: 'owner-topic-x7k2' });
    expect(await step('start')).toEqual({ status: 200, body: { state: 'on', testSent: true } });
    expect(sent.map((s) => s.topic)).toEqual(['owner-topic-x7k2']);
    expect(kv.data.size).toBe(0);
  });

  it('test: to the pending topic, or the one set; 409 when off', async () => {
    const { kv, sent, step } = setup();
    expect(await step('test')).toEqual({ status: 409, body: { error: 'turn notifications on first' } });
    expect(sent).toEqual([]);
    await step('start');
    expect(await step('test')).toEqual({ status: 200, body: { state: 'connecting', testSent: true } });
    await step('confirm');
    expect(await step('test')).toEqual({ status: 200, body: { state: 'on', testSent: true } });
    // Start's test, the connecting test, the test when on: all to the one topic, made at start.
    expect(sent).toHaveLength(3);
    expect(sent.every((s) => s.topic === sent[0]!.topic && TOPIC.test(s.topic))).toBe(true);
    expect(kv.data.size).toBe(0);
  });

  it('confirm: the pending topic moves into D1 and leaves KV; 409 with nothing pending; again when on, still on', async () => {
    const { kv, column, step } = setup();
    expect(await step('confirm')).toEqual({ status: 409, body: { error: 'nothing to confirm: turn notifications on first' } });
    await step('start');
    const topic = kv.data.get(pendingKey('u1'));
    expect(await step('confirm')).toEqual({ status: 200, body: { state: 'on' } });
    expect(column()).toBe(topic);
    expect(kv.data.has(pendingKey('u1'))).toBe(false);
    expect(await step('confirm')).toEqual({ status: 200, body: { state: 'on' } });
    expect(column()).toBe(topic);
  });

  it('off clears both: Cancel while connecting, Turn off when on', async () => {
    const { kv, column, step, state } = setup();
    await step('start');
    expect(await step('off')).toEqual({ status: 200, body: { state: 'off' } });
    expect(kv.data.size).toBe(0);
    await step('start');
    await step('confirm');
    expect(await step('off')).toEqual({ status: 200, body: { state: 'off' } });
    expect(column()).toBeNull();
    expect(await state()).toEqual({ state: 'off' });
  });

  it('when ntfy refuses the test, the state still changes, testSent is false, and the log names the user, never the topic', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { kv, step } = setup(500);
    expect(await step('start')).toEqual({ status: 200, body: { state: 'connecting', testSent: false } });
    const topic = kv.data.get(pendingKey('u1'))!;
    expect(await step('test')).toEqual({ status: 200, body: { state: 'connecting', testSent: false } });
    expect(warn).toHaveBeenCalledWith('notification test for user u1 failed: ntfy: HTTP 500');
    expect(warn.mock.calls.flat().join(' ')).not.toContain(topic);
    warn.mockRestore();
  });
});
