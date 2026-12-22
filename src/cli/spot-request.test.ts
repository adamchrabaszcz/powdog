import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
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

  it('runs on Sonnet, capped, for the owner only', () => {
    expect(workflow).toContain('--model sonnet');
    expect(workflow).toContain('--max-turns 40');
    expect(workflow).toContain("github.event.issue.author_association == 'OWNER'");
    expect(workflow).not.toMatch(/MEMBER|COLLABORATOR/);
  });

  it('may use only the tools ADR 0021 lists', () => {
    const tools = workflow.match(/--allowedTools "([^"]+)"/)?.[1]?.split(',');
    expect(tools).toEqual([
      // Only this issue, by its number: a planted instruction can't reach another issue.
      'Bash(gh issue view ${{ github.event.issue.number }}:*)',
      'Bash(gh issue comment ${{ github.event.issue.number }}:*)',
      'Bash(gh issue edit ${{ github.event.issue.number }} --add-label:*)',
      'Bash(npm run spot-check:*)',
      'Write(/tmp/**)',
      'Read',
      'Glob',
      'Grep',
      'WebFetch(domain:api.open-meteo.com)',
      'WebFetch(domain:geocoding-api.open-meteo.com)',
      'WebFetch(domain:liftradar.eu)',
      'WebFetch(domain:regions.avalanches.org)',
      'WebFetch(domain:raw.githubusercontent.com)',
    ]);
  });
});
