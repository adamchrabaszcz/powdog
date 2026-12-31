import { describe, expect, it } from 'vitest';
import { HOME_SCRIPT, PAGE_STATUS } from './home-script.ts';
import { renderRequestsPage } from './requests-page.ts';

// The admin's requests page (#270, ADR 0020): made-up requests, read back as text.

describe('renderRequestsPage', () => {
  const requests = [
    { id: 'r1', email: 'first@example.com', createdAt: '2026-12-21T17:05:00.000Z' },
    { id: 'r2', email: 'odd<name>@example.com', createdAt: '2026-12-22T08:30:00.000Z' },
  ];
  const page = renderRequestsPage(requests, 3);

  it('shows the seats taken of 50 and each request in order, its email escaped, when it asked in Warsaw’s time', () => {
    expect(page).toMatch(/^<!doctype html>/);
    expect(page).toContain('<a class="back" href="/app#more">‹ More</a>');
    expect(page).toContain('<h1>Access requests</h1><p class="muted">3 of 50 seats</p>');
    expect(page).toContain('<b>first@example.com</b><span class="muted">Mon 21 Dec, 18:05</span>');
    expect(page).toContain('<b>odd&lt;name&gt;@example.com</b><span class="muted">Tue 22 Dec, 09:30</span>');
    expect(page.indexOf('first@example.com')).toBeLessThan(page.indexOf('odd&lt;name&gt;'));
  });

  it('gives each row Accept and Turn down by the request’s id, the home script and the page’s status line', () => {
    expect(page).toContain(
      '<span class="acts"><button type="button" data-request="r1" data-decision="accept">Accept</button><button type="button" class="decline" data-request="r1" data-decision="decline">Turn down</button></span>',
    );
    expect(page.match(/<div class="row request" data-request-row>/g)).toHaveLength(2);
    expect(page).toContain(PAGE_STATUS);
    expect([...page.matchAll(/<script>([^]*?)<\/script>/g)].map((m) => m[1])).toEqual([HOME_SCRIPT]);
  });

  it('says when none wait', () => {
    expect(renderRequestsPage([], 1)).toContain('<p class="card">No requests waiting.</p>');
  });
});

describe('renderRequestsPage’s loop problems (#365, ADR 0026)', () => {
  const report = { id: 'p1', spot: 'praded', spotName: 'Praděd', mode: 'split' as const, loop: 'Example Peak <N>', reason: 'no-way-through', note: 'Fence & gate\nat 1200 m', createdAt: '2026-12-21T17:05:00.000Z', gone: false };
  const page = renderRequestsPage([], 1, [report, { ...report, id: 'p2', reason: 'dangerous', note: null, gone: true }]);

  it('lists each open problem: spot, loop and mode, its reason as a chip, the note and when, all escaped', () => {
    expect(page).toContain('<h2>Loop problems</h2>');
    expect(page).toContain(
      '<div class="row request" data-report-row><span><b>Praděd · Example Peak &lt;N&gt;</b><span class="muted">split · Mon 21 Dec, 18:05</span>' +
        '<span><span class="tmchip">⚑ no way through</span></span><span class="note">Fence &amp; gate\nat 1200 m</span></span>' +
        '<span class="acts"><button type="button" data-loop-report="p1">Done</button></span></div>',
    );
  });

  it('marks a dangerous one red with ⚠, and a loop the live build no longer has as gone', () => {
    expect(page).toContain('<span class="muted">split · <span class="gone">loop gone</span> · Mon 21 Dec, 18:05</span><span><span class="tmchip danger">⚠ dangerous</span></span></span>');
    expect(page.match(/<div class="row request" data-report-row>/g)).toHaveLength(2);
  });

  it('says when none are open', () => {
    expect(renderRequestsPage([], 1)).toContain('<p class="card">No problems open.</p>');
  });
});
