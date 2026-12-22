import { describe, expect, it } from 'vitest';
import { addRequest, deleteRequest, getRequest, isUser, isWaiting, listRequests, requestsLastHour, userCount, waitingRequests } from './access-requests.ts';
import { fakeD1 } from './fake-cloudflare.ts';

// Requests for access in D1 (#270): the real migration SQL on Node's SQLite, made-up emails.

const NOW = Date.parse('2026-12-22T12:00:00Z');

describe('access requests in D1', () => {
  it('stores one request per email, says whether it added one, and lists them oldest first', async () => {
    const { d1 } = fakeD1();
    expect(await addRequest(d1, 'b@example.com', NOW - 60_000)).toBe(true);
    expect(await addRequest(d1, 'a@example.com', NOW)).toBe(true);
    expect(await addRequest(d1, 'b@example.com', NOW)).toBe(false);
    const list = await listRequests(d1);
    expect(list.map((r) => [r.email, r.createdAt])).toEqual([
      ['b@example.com', new Date(NOW - 60_000).toISOString()],
      ['a@example.com', new Date(NOW).toISOString()],
    ]);
    expect(list[0]!.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(await isWaiting(d1, 'a@example.com')).toBe(true);
    expect(await isWaiting(d1, 'c@example.com')).toBe(false);
  });

  it('counts those of the last hour and all waiting', async () => {
    const { d1 } = fakeD1();
    await addRequest(d1, 'old@example.com', NOW - 3_600_000);
    await addRequest(d1, 'new@example.com', NOW - 3_599_000);
    expect(await requestsLastHour(d1, NOW)).toBe(1);
    expect(await waitingRequests(d1)).toBe(2);
  });

  it('gets and deletes one by id; deleting again changes nothing', async () => {
    const { d1 } = fakeD1();
    await addRequest(d1, 'a@example.com', NOW);
    const [r] = await listRequests(d1);
    expect(await getRequest(d1, r!.id)).toEqual(r);
    expect(await getRequest(d1, 'nope')).toBeNull();
    await deleteRequest(d1, r!.id);
    await deleteRequest(d1, r!.id);
    expect(await listRequests(d1)).toEqual([]);
  });

  it('knows a user by their email in any case, and counts the users', async () => {
    const { d1, sqlite } = fakeD1();
    expect(await userCount(d1)).toBe(0);
    sqlite.prepare("INSERT INTO users (id, email, created_at) VALUES ('u1', 'Rider@Example.com', '2026-12-01T00:00:00Z')").run();
    expect(await isUser(d1, 'rider@example.com')).toBe(true);
    expect(await isUser(d1, 'other@example.com')).toBe(false);
    expect(await userCount(d1)).toBe(1);
  });
});
