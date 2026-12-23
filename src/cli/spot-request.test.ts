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

  it('may use only the tools ADR 0021 lists: the checkout, the request, its point and notes, its three files, the checker and three hosts', () => {
    // No EAWS host: spot-check finds the region in the pinned region files.
    // `//` is an absolute path in Claude Code's permission rules, `./` the checkout.
    expect(allowed.split(',')).toEqual([
      'Read(./**)',
      'Glob(./**)',
      'Grep(./**)',
      'Read(//tmp/issue.json)',
      'Read(//tmp/point.json)',
      'Read(//tmp/notes.txt)',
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

  const step = (name: string) => {
    const start = workflow.indexOf(`- name: ${name}\n`);
    expect(start, name).toBeGreaterThan(-1);
    const end = workflow.indexOf('\n      - ', start + 1);
    return workflow.slice(start, end === -1 ? undefined : end);
  };

  it('posts only one of the three labels, the changes from spot-result (#289)', () => {
    const post = step('Post the result and its label');
    expect(post).toContain('spot-checked|spot-duplicate|spot-unclear) ;;');
    expect(post).toMatch(/\*\) echo "::error::[^"]*"; exit 1 ;;/);
    // Validated before spot-result reads it, which refuses any other label too.
    expect(post.indexOf('case "$label"')).toBeLessThan(post.indexOf('spot-result'));
    expect(post).toContain('actions="$(npm run --silent spot-result -- "$label" "$current")"');
    expect(post).toContain(`for name in $(jq -r '.remove[]' <<< "$actions"); do`);
    expect(post).toContain('--remove-label "$name"');
    expect(post).toContain('--add-label "$add"');
    expect(post).not.toContain('--add-label "$label"');
  });

  it('edits the checking comment into the result, and closes a duplicate with the reopen line (#289)', () => {
    const post = step('Post the result and its label');
    expect(post).toContain('gh api -X PATCH "repos/$REPO/issues/comments/$COMMENT_ID" -F body=@/tmp/comment.md');
    expect(post).not.toContain('gh issue comment');
    expect(post).toContain("sed -i 's/<!-- spot-check:checking -->//g' /tmp/comment.md");
    expect(post).toContain('<!-- spot-check:result -->');
    expect(post).toContain('If you meant a different place, reopen this issue and add `/spot <coordinates or notes>`.');
    expect(post).toContain('-f state=closed -f state_reason=duplicate');
  });

  it('starts on an issue comment too (#289)', () => {
    expect(workflow).toMatch(/^on:\n {2}issues:\n {4}types: \[opened, labeled\]\n {2}issue_comment:\n {4}types: \[created\]\n/m);
  });

  const jobIf = workflow.match(/^ {4}if: >-\n((?: {6}.*\n)+)/m)?.[1] ?? '';

  it('starts from a comment only on a spot request, not a pull request, by the owner, saying exactly /spot (#289)', () => {
    const split = jobIf.indexOf("(github.event_name == 'issue_comment'");
    expect(split).toBeGreaterThan(0);
    const [issues, comment] = [jobIf.slice(0, split), jobIf.slice(split)];
    expect(issues).toContain("github.event_name == 'issues'");
    expect(issues).toContain("github.event.issue.author_association == 'OWNER'");
    expect(comment).toContain("github.event_name == 'issue_comment'");
    expect(comment).toContain('!github.event.issue.pull_request');
    expect(comment).toContain("contains(github.event.issue.labels.*.name, 'spot-request')");
    expect(comment).toContain("github.event.comment.author_association == 'OWNER'");
    // Exactly `/spot`, or `/spot` then a space or a new line: so `/spotlight` can't match.
    expect([...comment.matchAll(/github\.event\.comment\.body == '([^']*)'/g)].map((m) => m[1])).toEqual(['/spot']);
    // fromJSON turns the JSON string "\n" into a new line, which an expression's string can't write.
    const starts = [
      "startsWith(github.event.comment.body, '/spot ')",
      `startsWith(github.event.comment.body, format('/spot{0}', fromJSON('"\\n"')))`,
      `startsWith(github.event.comment.body, format('/spot{0}', fromJSON('"\\r\\n"')))`,
    ];
    for (const start of starts) expect(comment).toContain(start);
    expect(comment.split('startsWith(').length - 1).toBe(starts.length);
    expect(jobIf).not.toMatch(/contains\(github\.event\.comment\.body/);
  });

  // Every `run:` script, one line or a `|` block.
  const scripts = (() => {
    const lines = workflow.split('\n');
    const found: string[] = [];
    lines.forEach((line, i) => {
      const m = line.match(/^(\s*)(?:- )?run: (.*)$/);
      if (!m) return;
      if (m[2] !== '|') return void found.push(m[2] ?? '');
      const indent = (m[1] ?? '').length;
      const block: string[] = [];
      for (const next of lines.slice(i + 1)) {
        if (next.trim() && next.search(/\S/) <= indent) break;
        block.push(next);
      }
      found.push(block.join('\n'));
    });
    return found;
  })();

  it('passes no issue or comment text into a script: only through env (#289)', () => {
    expect(scripts.length).toBeGreaterThan(5);
    for (const script of scripts) expect(script).not.toContain('${{');
    expect([...workflow.matchAll(/^.*github\.event\.comment\.body.*$/gm)].filter((m) => !jobIf.includes(m[0])).map((m) => m[0].trim())).toEqual([
      'BODY: ${{ github.event.comment.body }}',
    ]);
  });

  it('reads the owner’s notes into a file, always there, before the model (#289)', () => {
    const notes = step("Read the owner's notes");
    expect(notes).toContain(': > /tmp/notes.txt');
    expect(notes).toContain('notes="${BODY:5}"');
    // In any case, as the job's `if:` matches `/spot` ignoring case (#295).
    expect(notes).toContain('[ "${notes,,}" != recheck ]');
    expect(workflow.indexOf("- name: Read the owner's notes")).toBeLessThan(workflow.indexOf('- name: Check the request'));
    expect(workflow).toContain('/tmp/notes.txt holds the owner\'s notes from a /spot comment');
  });

  it('shows at once that it’s checking: a 👀, a reopen and one checking comment, before checkout (#289)', () => {
    const checkout = workflow.indexOf('uses: actions/checkout@');
    for (const name of ['React to the /spot comment', 'Reopen a closed request', 'Post the checking comment']) {
      expect(workflow.indexOf(`- name: ${name}\n`), name).toBeLessThan(checkout);
    }
    expect(step('React to the /spot comment')).toContain('-f content=eyes');
    // Any check of a closed request, the label added again too, not only /spot (#295).
    expect(step('Reopen a closed request')).toContain("if: github.event.issue.state == 'closed'\n");
    const checking = step('Post the checking comment');
    expect(checking).toContain('id: checking');
    expect(checking).toContain('select(.user.login == "github-actions[bot]" and (.body | contains("<!-- spot-check:checking -->")))');
    expect(checking).toContain("printf '🔍 Checking this request… [the run](%s)\\n\\n<!-- spot-check:checking -->' \"$RUN_URL\"");
    expect(checking).toContain('echo "id=$id" >> "$GITHUB_OUTPUT"');
  });

  it('turns the checking comment into "the check failed" on a failure, not on a cancel (#289)', () => {
    const failed = step('Say the check failed');
    expect(failed).toContain("if: failure() && steps.checking.outputs.id != '' && steps.post.outputs.posted != 'true'");
    // A result already posted is never overwritten by a label or close failing after it.
    const post = step('Post the result and its label');
    expect(post).toContain('id: post');
    expect(post.indexOf('echo "posted=true" >> "$GITHUB_OUTPUT"')).toBeGreaterThan(post.indexOf('-F body=@/tmp/comment.md'));
    expect(failed).toContain('⚠️ The check failed: [see the run](%s).');
    expect(failed).toContain('<!-- spot-check:result -->');
    expect(failed).toContain('gh api -X PATCH "repos/$REPO/issues/comments/$COMMENT_ID"');
    expect(workflow).not.toContain('cancelled()');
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
