import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { liftradarIndexUrl } from '../core/lift-status.ts';
import { COUNTRIES } from '../core/spots.ts';

// The spot request form and its bot (#272, ADR 0021), read as text: no YAML dependency. Here, not in
// src/core, as it reads the repository's files (ADR 0010).

const ROOT = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, ROOT), 'utf8');
const form = read('.github/ISSUE_TEMPLATE/spot.yml');
const workflow = read('.github/workflows/spot-check.yml');

describe('the Spot request form (#272)', () => {
  it('labels every request spot-request, which starts the bot', () => {
    expect(form).toMatch(/^name: Spot request$/m);
    expect(form).toMatch(/^labels: \[spot-request\]$/m);
  });

  it('offers exactly the catalogue’s countries', () => {
    const block = form.match(/id: country\n[\s\S]*?options:\n((?:\s+- .+\n)+)/)?.[1] ?? '';
    expect([...block.matchAll(/- (\S+)/g)].map((m) => m[1])).toEqual([...COUNTRIES]);
  });

  it('writes the "What and why" and "Done when" sections the format check looks for', () => {
    const labels = [...form.matchAll(/^\s+label: (.+)$/gm)].map((m) => m[1]);
    expect(labels).toEqual(['Spot name', 'Country', 'Coordinates', 'What and why', 'Done when']);
  });

  it('makes the coordinates optional: a point or a map link, else the bot searches by the name', () => {
    const field = form.match(/id: coordinates\n([\s\S]*?)\n {2}- type:/)?.[1] ?? '';
    expect(field).toContain('required: false');
    expect(field).toMatch(/description: "Optional\. .*map link.*maps\.app\.goo\.gl.*by its name\."/);
    // Every other field stays required.
    expect([...form.matchAll(/required: (true|false)/g)].map((m) => m[1])).toEqual(['true', 'true', 'false', 'true', 'true']);
  });
});

describe('the spot-check workflow (#272)', () => {
  it('pins every action to a full commit SHA with its version, the same pins as claude.yml and test.yml', () => {
    const uses = [...workflow.matchAll(/uses: (\S+)( # \S+)?/g)];
    expect(uses.length).toBeGreaterThan(0);
    const others = read('.github/workflows/claude.yml') + read('.github/workflows/test.yml');
    for (const [line, ref, version] of uses) {
      expect(ref, line).toMatch(/@[0-9a-f]{40}$/);
      expect(version, line).toMatch(/^ # v\d/);
      expect(others, line).toContain(`${ref}${version}`);
    }
  });

  it('leaves no token in the checkout the model may read', () => {
    expect(workflow).toMatch(/uses: actions\/checkout@\S+ # \S+\n\s+with:\n(\s+.+\n)*?\s+persist-credentials: false\n/);
  });

  it('sends the bot to the LiftRadar index the collector reads, and no other LiftRadar address (#292)', () => {
    const named = [...workflow.matchAll(/https:\/\/liftradar\.eu\/\S*/g)].map((m) => m[0]);
    expect(named).toEqual([liftradarIndexUrl()]);
  });

  it('runs on Sonnet, capped, for the owner only', () => {
    expect(workflow).toContain('--model sonnet');
    expect(workflow).toContain('--max-turns 40');
    expect(workflow).toContain("github.event.issue.author_association == 'OWNER'");
    expect(workflow).not.toMatch(/MEMBER|COLLABORATOR/);
  });

  const allowed = workflow.match(/--allowedTools "([^"]+)"/)?.[1] ?? '';

  it('may use only the tools ADR 0021 lists: the checkout, its three files, the checker and three hosts', () => {
    // No EAWS host: spot-check finds the region in the pinned region files.
    // `//` is an absolute path in Claude Code's permission rules, `./` the checkout.
    expect(allowed.split(',')).toEqual([
      'Read(./**)',
      'Glob(./**)',
      'Grep(./**)',
      'Read(//tmp/issue.json)',
      'Read(//tmp/point.json)',
      'Write(//tmp/spot.json)',
      'Write(//tmp/comment.md)',
      'Write(//tmp/label)',
      'Bash(npm run spot-check -- /tmp/spot.json)',
      'WebFetch(domain:api.open-meteo.com)',
      'WebFetch(domain:geocoding-api.open-meteo.com)',
      'WebFetch(domain:liftradar.eu)',
    ]);
  });

  it('gives the model no gh and no GitHub host: plain steps read the issue and post', () => {
    expect(allowed).not.toContain('gh ');
    expect(allowed).not.toContain('raw.githubusercontent.com');
  });

  it('keeps its concurrency in the job, so a skipped label event cancels nothing', () => {
    expect(workflow).not.toMatch(/^concurrency:/m);
    expect(workflow).toMatch(/^ {4}concurrency:\n {6}group: spot-check-\$\{\{ github\.event\.issue\.number \}\}\n {6}cancel-in-progress: true$/m);
  });

  it('posts only one of the three labels', () => {
    const post = workflow.slice(workflow.indexOf('- name: Post the comment and the label'));
    expect(post).toContain('spot-checked|spot-duplicate|spot-unclear) ;;');
    expect(post).toMatch(/\*\) echo "::error::[^"]*"; exit 1 ;;/);
    expect(post).toContain('--add-label "$label"');
  });

  it('reads the request’s point by code, before the model, as JSON only', () => {
    expect(workflow).toContain('run: npm run --silent spot-point -- /tmp/issue.json > /tmp/point.json');
    expect(workflow.indexOf('spot-point --')).toBeLessThan(workflow.indexOf('- name: Check the request'));
  });

  it('reads the EAWS region files from one pinned commit', () => {
    expect(workflow).toMatch(/^ {6}EAWS_REGIONS_SHA: [0-9a-f]{40}$/m);
    expect(workflow).toContain('git fetch -q --depth 1 origin "$EAWS_REGIONS_SHA"');
  });
});
