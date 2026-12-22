import { describe, expect, it } from 'vitest';
import { MAX_TOKEN_LENGTH, SITEVERIFY, verifyTurnstile } from './turnstile.ts';

// Turnstile's check (#270) against a fake siteverify: nothing leaves the test.

const SECRET = 'test-secret-not-real';

/** A fake fetch answering `answer` (or throwing it), keeping what was sent. */
const fake = (answer: Response | Error) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    if (answer instanceof Error) throw answer;
    return answer.clone();
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
};

describe('verifyTurnstile', () => {
  it('posts the secret and the token as a form to siteverify, and no remoteip; a success is a person', async () => {
    const { fetchFn, calls } = fake(Response.json({ success: true }));
    expect(await verifyTurnstile(fetchFn, SECRET, 'token-1')).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(SITEVERIFY);
    expect(SITEVERIFY).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(calls[0]!.init.method).toBe('POST');
    const body = calls[0]!.init.body as URLSearchParams;
    expect([...body.entries()]).toEqual([
      ['secret', SECRET],
      ['response', 'token-1'],
    ]);
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('is false for a failed check, an error status, junk, a network failure or a timeout', async () => {
    const answers = [
      Response.json({ success: false, 'error-codes': ['invalid-input-response'] }),
      Response.json({ success: 'true' }),
      Response.json({ success: true }, { status: 500 }),
      new Response('not json'),
      new Error('network down'),
      new DOMException('timed out', 'TimeoutError'),
    ];
    for (const a of answers) expect(await verifyTurnstile(fake(a).fetchFn, SECRET, 'token-1')).toBe(false);
  });

  it('refuses no token or one longer than Turnstile’s limit without asking', async () => {
    const { fetchFn, calls } = fake(Response.json({ success: true }));
    expect(await verifyTurnstile(fetchFn, SECRET, null)).toBe(false);
    expect(await verifyTurnstile(fetchFn, SECRET, '')).toBe(false);
    expect(await verifyTurnstile(fetchFn, SECRET, 'x'.repeat(MAX_TOKEN_LENGTH + 1))).toBe(false);
    expect(calls).toHaveLength(0);
    expect(await verifyTurnstile(fetchFn, SECRET, 'x'.repeat(MAX_TOKEN_LENGTH))).toBe(true);
  });
});
