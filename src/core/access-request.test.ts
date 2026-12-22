import { describe, expect, it } from 'vitest';
import { type AskFacts, DEFAULT_ASK_LIMITS, SEATS, decideAsk, normaliseEmail, parseDecision } from './access-request.ts';

// Asking for access (#270, ADR 0020): the email's shape and the form's answer, from made-up facts.

describe('normaliseEmail', () => {
  it('trims and lowercases a plausible email', () => {
    expect(normaliseEmail('  Rider@Example.COM ')).toBe('rider@example.com');
    expect(normaliseEmail('a.b+c@mail.example.com')).toBe('a.b+c@mail.example.com');
  });

  it('refuses anything that isn’t one: no @, two, no domain dot, spaces, too long, not a string', () => {
    const long = `${'a'.repeat(243)}@example.com`; // 255 characters
    expect(long).toHaveLength(255);
    expect(normaliseEmail(`${'a'.repeat(242)}@example.com`)).not.toBeNull(); // 254
    for (const bad of ['', '   ', 'rider', 'rider@', '@example.com', 'a@b@example.com', 'rider@example', 'rider@.example.com', 'rider@example.com.', 'rider@example..com', 'ri der@example.com', 'rider@exa\tmple.com', long, 42, null, undefined, ['a@example.com']])
      expect(normaliseEmail(bad), String(bad)).toBeNull();
  });
});

describe('parseDecision', () => {
  it('takes an id and accept or decline, nothing else', () => {
    expect(parseDecision({ id: 'abc', decision: 'accept' })).toEqual({ id: 'abc', decision: 'accept' });
    expect(parseDecision({ id: 'abc', decision: 'decline', extra: 1 })).toEqual({ id: 'abc', decision: 'decline' });
    for (const bad of [null, 'accept', [], {}, { id: 'abc' }, { id: '', decision: 'accept' }, { id: 7, decision: 'accept' }, { id: 'abc', decision: 'ACCEPT' }, { id: 'x'.repeat(65), decision: 'accept' }])
      expect(parseDecision(bad), JSON.stringify(bad)).toBeNull();
  });
});

describe('decideAsk', () => {
  const facts = (over: Partial<AskFacts> = {}): AskFacts => ({ human: true, emailOk: true, known: false, lastHour: 0, waiting: 0, ...over });

  it('stores and notifies only a new email; a waiting or known one hears the same thanks', () => {
    expect(decideAsk(facts())).toEqual({ outcome: 'thanks', store: true });
    expect(decideAsk(facts({ known: true }))).toEqual({ outcome: 'thanks', store: false });
  });

  it('checks the person first, then the shape', () => {
    expect(decideAsk(facts({ human: false, emailOk: false }))).toEqual({ outcome: 'not-human', store: false });
    expect(decideAsk(facts({ emailOk: false }))).toEqual({ outcome: 'bad-email', store: false });
  });

  it('is busy at either limit, for a known email too, so the answer never tells them apart', () => {
    const { maxPerHour, maxWaiting } = DEFAULT_ASK_LIMITS;
    expect([maxPerHour, maxWaiting]).toEqual([10, 50]);
    expect(decideAsk(facts({ lastHour: maxPerHour - 1, waiting: maxWaiting - 1 })).outcome).toBe('thanks');
    for (const known of [false, true]) {
      expect(decideAsk(facts({ known, lastHour: maxPerHour }))).toEqual({ outcome: 'busy', store: false });
      expect(decideAsk(facts({ known, waiting: maxWaiting }))).toEqual({ outcome: 'busy', store: false });
    }
  });

  it('takes other limits passed in', () => {
    expect(decideAsk(facts({ lastHour: 1 }), { maxPerHour: 1, maxWaiting: 5 }).outcome).toBe('busy');
    expect(decideAsk(facts({ lastHour: 20 }), { maxPerHour: 100, maxWaiting: 5 }).outcome).toBe('thanks');
  });

  it('counts the free plan’s 50 seats', () => {
    expect(SEATS).toBe(50);
  });
});
