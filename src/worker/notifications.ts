// A user's notifications (#172, ADR 0007, 0015): off, connecting or on, and the steps between them. The
// Worker makes the topic; it waits in KV while the user connects the ntfy app, and moves into
// `users.ntfy_topic`, where the alerts read it, only once they say a test message arrived. The topic
// works like a password: it's never in an answer or a log, only on the user's own page.

import type { NotificationsView } from '../web/more-screen.ts';
import { type Message, notify } from './notify.ts';
import { setTopic, topicOf } from './users.ts';

export const STEPS = ['start', 'test', 'confirm', 'off'] as const;
export type Step = (typeof STEPS)[number];

/** The topic waiting for "I got it", per user; gone after a week if they never get there. */
export const pendingKey = (userId: string) => `ntfy-pending:${userId}`;
export const PENDING_TTL_SECONDS = 7 * 24 * 3600;

export const TEST_MESSAGE: Message = { title: 'powdog', message: 'Notifications are on: this is a test.' };

const TOPIC_PREFIX = 'powdog-';
const TOPIC_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const TOPIC_LENGTH = 24;

/**
 * A new private topic: "powdog-" and 24 random letters and digits, about 124 bits. A byte from 252 up is
 * thrown away, so each of the 36 characters is equally likely.
 */
export function newTopic(): string {
  const limit = 256 - (256 % TOPIC_CHARS.length);
  let out = '';
  while (out.length < TOPIC_LENGTH) {
    for (const b of crypto.getRandomValues(new Uint8Array(TOPIC_LENGTH))) {
      if (b < limit && out.length < TOPIC_LENGTH) out += TOPIC_CHARS[b % TOPIC_CHARS.length];
    }
  }
  return TOPIC_PREFIX + out;
}

/** The step a request asks for, or null for anything else. */
export function parseStep(body: unknown): Step | null {
  const step = (body as { step?: unknown } | null)?.step;
  return STEPS.find((s) => s === step) ?? null;
}

/** The user's state, with the topic for their own page only: the confirmed one, else the pending one. */
export async function notificationsOf(db: D1Database, kv: KVNamespace, userId: string): Promise<NotificationsView> {
  const topic = await topicOf(db, userId);
  if (topic) return { state: 'on', topic };
  const pending = await kv.get(pendingKey(userId));
  return pending ? { state: 'connecting', topic: pending } : { state: 'off' };
}

/** Sends the test message; a failure is logged by user and reason, never the topic, and only returns false. */
async function sendTest(fetchFn: typeof fetch, userId: string, topic: string): Promise<boolean> {
  try {
    await notify(fetchFn, topic, TEST_MESSAGE);
    return true;
  } catch (e) {
    console.warn(`notification test for user ${userId} failed: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

export type StepAnswer = { status: 200; body: { state: NotificationsView['state']; testSent?: boolean } } | { status: 409; body: { error: string } };

/**
 * One step, as `PUT /api/me/notifications` takes it. start: a pending topic (the one waiting, or a new one)
 * and a test message, or only the test when already on; test: to the current topic; confirm: the pending
 * topic becomes the user's; off: both cleared (also Cancel). The answer is the state, never the topic.
 */
export async function notificationStep(db: D1Database, kv: KVNamespace, userId: string, step: Step, fetchFn: typeof fetch): Promise<StepAnswer> {
  const now = await notificationsOf(db, kv, userId);
  if (step === 'start' && now.state !== 'on') {
    const topic = now.state === 'connecting' ? now.topic : newTopic();
    await kv.put(pendingKey(userId), topic, { expirationTtl: PENDING_TTL_SECONDS });
    return { status: 200, body: { state: 'connecting', testSent: await sendTest(fetchFn, userId, topic) } };
  }
  if (step === 'start' || step === 'test') {
    if (now.state === 'off') return { status: 409, body: { error: 'turn notifications on first' } };
    return { status: 200, body: { state: now.state, testSent: await sendTest(fetchFn, userId, now.topic) } };
  }
  if (step === 'confirm') {
    if (now.state === 'on') return { status: 200, body: { state: 'on' } };
    if (now.state === 'off') return { status: 409, body: { error: 'nothing to confirm: turn notifications on first' } };
    await setTopic(db, userId, now.topic);
    await kv.delete(pendingKey(userId));
    return { status: 200, body: { state: 'on' } };
  }
  await setTopic(db, userId, null);
  await kv.delete(pendingKey(userId));
  return { status: 200, body: { state: 'off' } };
}
