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
const acceptWorkflow = read('.github/workflows/spot-accept.yml');
const setWorkflow = read('.github/workflows/spot-set.yml');

/** One space for every run of white space, so an expression reads the same however it's wrapped. */
const squash = (text: string) => text.replace(/\s+/g, ' ');
/**
 * `/spot accept` alone, then a space, a new line or CRLF (#273): what starts spot-accept.yml and what the check
 * leaves out, the same words in both. Expressions compare ignoring case, so in any case.
 */
const ACCEPT_MATCH = [
  "github.event.comment.body == '/spot accept'",
  "startsWith(github.event.comment.body, '/spot accept ')",
  `startsWith(github.event.comment.body, format('/spot accept{0}', fromJSON('"\\n"')))`,
  `startsWith(github.event.comment.body, format('/spot accept{0}', fromJSON('"\\r\\n"')))`,
].join(' || ');
/** `/spot set`, then a space, a new line or CRLF (#303): what starts spot-set.yml. */
const SET_STARTS = [
  "startsWith(github.event.comment.body, '/spot set ')",
  `startsWith(github.event.comment.body, format('/spot set{0}', fromJSON('"\\n"')))`,
  `startsWith(github.event.comment.body, format('/spot set{0}', fromJSON('"\\r\\n"')))`,
].join(' || ');
/** …and what the check leaves out: `/spot set` alone too, as it leaves out `/spot accept`. */
const SET_MATCH = `github.event.comment.body == '/spot set' || ${SET_STARTS}`;

/** Every `run:` script of a workflow, one line or a `|` block. */
function scriptsOf(text: string): string[] {
  const lines = text.split('\n');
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
}

/** A step of a workflow by its name, up to the next step. */
function stepOf(text: string, name: string): string {
  const start = text.indexOf(`- name: ${name}\n`);
  expect(start, name).toBeGreaterThan(-1);
  const end = text.indexOf('\n      - ', start + 1);
  return text.slice(start, end === -1 ? undefined : end);
}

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
    // The accept job's workflow is this repository's own, at the same commit: a path, no SHA (#273).
    const uses = [...workflow.matchAll(/uses: (\S+)( # \S+)?/g)].filter(([, ref]) => ref !== './.github/workflows/spot-accept.yml');
    expect(uses.length).toBeGreaterThan(0);
    expect(workflow.match(/uses: \.\/\S+/g)).toEqual(['uses: ./.github/workflows/spot-accept.yml']);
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

  it('runs on Sonnet, capped, for the owner and the app’s requests only (#274)', () => {
    expect(workflow).toContain('--model sonnet');
    expect(workflow).toContain('--max-turns 40');
    expect(workflow).toContain("github.event.issue.author_association == 'OWNER'");
    expect(workflow).not.toMatch(/MEMBER|COLLABORATOR/);
    // The one other author: the GitHub App's bot that files the app's requests, by its login (ADR 0023).
    expect([...workflow.matchAll(/user\.login == '([^']+)'/g)].map((m) => m[1])).toEqual(['powdog-suggest[bot]']);
  });

  it('lets the Claude step run for that App’s bot, the one the job’s if: names, and no other (#318)', () => {
    // claude-code-action refuses a run a bot started unless the bot is in its allowed_bots: without it, a
    // request filed from the app passed the if: and then failed in the step (#317).
    const step = workflow.slice(workflow.indexOf('- name: Check the request'));
    const allowed = [...workflow.matchAll(/allowed_bots: (.+)/g)].map((m) => m[1]);
    expect(allowed).toEqual(['powdog-suggest[bot]']);
    expect(step).toMatch(/\n {8}with:\n(?: {10}.*\n)*? {10}allowed_bots: powdog-suggest\[bot\]\n/);
    const named = [...workflow.matchAll(/user\.login == '([^']+)'/g)].map((m) => m[1]);
    expect(allowed).toEqual(named);
  });

  const allowed = workflow.match(/--allowedTools "([^"]+)"/)?.[1] ?? '';

  it('may use only the tools ADR 0021 lists: the checkout, the request, its point and notes, its three files, the checker and three hosts', () => {
    // No EAWS host: spot-check finds the region in the pinned region files.
    // `//` is an absolute path in Claude Code's permission rules, `./` the checkout. Writing a file needs an
    // `Edit(…)` rule: a `Write(…)` one no longer lets Claude Code write it, so the bot wrote no label (#403).
    expect(allowed.split(',')).toEqual([
      'Read(./**)',
      'Glob(./**)',
      'Grep(./**)',
      'Read(//tmp/issue.json)',
      'Read(//tmp/point.json)',
      'Read(//tmp/notes.txt)',
      'Edit(//tmp/spot.json)',
      'Edit(//tmp/comment.md)',
      'Edit(//tmp/label)',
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

  const step = (name: string) => stepOf(workflow, name);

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
    expect([...comment.matchAll(/github\.event\.comment\.body == '([^']*)'/g)].map((m) => m[1])).toEqual(['/spot', '/spot accept', '/spot set']);
    // fromJSON turns the JSON string "\n" into a new line, which an expression's string can't write.
    const starts = [
      "startsWith(github.event.comment.body, '/spot ')",
      `startsWith(github.event.comment.body, format('/spot{0}', fromJSON('"\\n"')))`,
      `startsWith(github.event.comment.body, format('/spot{0}', fromJSON('"\\r\\n"')))`,
    ];
    for (const start of starts) expect(comment).toContain(start);
    // A comment starts it for the owner only, never the App's bot (#274).
    expect(comment).not.toContain('powdog-suggest');
    // And never `/spot accept` the same way, which is spot-accept.yml's (#273).
    const accept = comment.slice(comment.indexOf('!(github.event.comment.body'));
    expect(squash(accept).startsWith(`!(${ACCEPT_MATCH})`)).toBe(true);
    // Nor `/spot set` (#303): spot-set.yml's, by code, never the model's notes.
    expect(squash(accept).trim()).toBe(`!(${ACCEPT_MATCH}) && !(${SET_MATCH}))`);
    expect(comment.slice(0, comment.indexOf('!(github.event.comment.body')).split('startsWith(').length - 1).toBe(starts.length);
    expect(jobIf).not.toMatch(/contains\(github\.event\.comment\.body/);
  });

  it('starts on a spot-request issue the owner opened or the App powdog-suggest filed, opened or labeled as before (#274)', () => {
    const issues = squash(jobIf.slice(0, jobIf.indexOf("(github.event_name == 'issue_comment'")));
    expect(issues.trim()).toBe(
      "(github.event_name == 'issues' && contains(github.event.issue.labels.*.name, 'spot-request') && " +
        "(github.event.issue.author_association == 'OWNER' || github.event.issue.user.login == 'powdog-suggest[bot]') && " +
        "(github.event.action == 'opened' || (github.event.action == 'labeled' && github.event.label.name == 'spot-request'))) ||",
    );
  });

  const scripts = scriptsOf(workflow);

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

  it('verifies the entry by code after the model and before the post, and checks it again (#273)', () => {
    const at = (name: string) => workflow.indexOf(`- name: ${name}\n`);
    expect(at('Check the request')).toBeLessThan(at('Verify the entry'));
    expect(at('Verify the entry')).toBeLessThan(at('Post the result and its label'));
    const verify = step('Verify the entry');
    expect(verify).toContain('id: verify');
    // Only a request the model's check passed; the region files are already in the checkout.
    expect(verify).toContain('if [ "$label" != spot-checked ] || [ ! -f /tmp/spot.json ]; then exit 0; fi');
    // An entry it can't read makes the request unclear, not a failed run.
    expect(verify).toContain('if ! npm run --silent spot-verify -- /tmp/spot.json --sources /tmp/sources.md; then\n            echo spot-unclear > /tmp/label');
    expect(verify.indexOf('spot-verify --')).toBeLessThan(verify.indexOf('npm run --silent spot-check -- /tmp/spot.json > /tmp/check.md'));
    // spot-check's result on the verified entry decides: not ok is unclear.
    expect(verify).toContain('if [ "$result" -ne 0 ]; then echo spot-unclear > /tmp/label; fi');
  });

  it('applies the owner’s earlier /spot set comments again after the verifiers, the owner’s only (#303)', () => {
    const verify = step('Verify the entry');
    const sets = `gh api --paginate "repos/$REPO/issues/$ISSUE/comments" --jq '.[] | select(.author_association == "OWNER" and (.body | test("^/spot set(\\\\s|$)"; "i"))) | .body | tojson' > /tmp/sets.jsonl`;
    expect(verify).toContain(sets);
    expect(verify).toContain('GH_TOKEN: ${{ github.token }}');
    const apply = verify.indexOf('npm run --silent spot-set -- --recheck /tmp/spot.json /tmp/sources.md /tmp/sets.jsonl');
    // After spot-verify, before the check that decides, and before the table is read for what's left.
    expect(verify.indexOf('spot-verify --')).toBeLessThan(verify.indexOf(sets));
    expect(verify.indexOf(sets)).toBeLessThan(apply);
    expect(apply).toBeLessThan(verify.indexOf('npm run --silent spot-check -- /tmp/spot.json > /tmp/check.md'));
    // No other comments: no author but the owner, and no association but OWNER anywhere in the workflow.
    expect(verify.match(/author_association/g)?.length).toBe(1);
    expect(workflow).not.toMatch(/MEMBER|COLLABORATOR|CONTRIBUTOR/);
  });

  it('opens a pull request by itself only when the check is ok and nothing is left to verify (#273)', () => {
    const verify = step('Verify the entry');
    expect(verify.split('ready=true').length - 1).toBe(1);
    const ready = verify.slice(verify.indexOf('if [ "$result" -ne 0 ]; then\n'));
    expect(ready).toMatch(/^if \[ "\$result" -ne 0 \]; then\n.*\n\s+elif \[ -z "\$left" \]; then\n.*\n\s+echo "ready=true" >> "\$GITHUB_OUTPUT"\n\s+else\n/);
    expect(verify).toContain(`left="$(jq -r '(.verify // []) | join(", ")' /tmp/spot.json)"`);
    // ICON-D2's coverage unknown is left to verify too.
    expect(verify).toContain("if grep -q '<!-- spot-verify:icon-d2 unknown -->' /tmp/sources.md; then left=");
    expect(verify).toContain('`/spot accept` opens the pull request anyway');
    expect(workflow).toMatch(/^ {4}outputs:\n {6}ready: \$\{\{ steps\.verify\.outputs\.ready \}\}\n/m);
    expect(workflow).toContain(
      [
        '  accept:',
        '    needs: check',
        "    if: needs.check.outputs.ready == 'true'",
        '    permissions:',
        '      contents: read',
        '      issues: write',
        '    uses: ./.github/workflows/spot-accept.yml',
        '    with:',
        '      from_check: true',
        '    # Only the App\'s two secrets, not every secret the repository has (the Claude token stays here).',
        '    secrets:',
        '      SPOT_APP_ID: ${{ secrets.SPOT_APP_ID }}',
        '      SPOT_APP_PRIVATE_KEY: ${{ secrets.SPOT_APP_PRIVATE_KEY }}',
      ].join('\n'),
    );
    expect(workflow).not.toContain('secrets: inherit');
  });

  it('posts code’s part after the model’s, with only code’s markers in it (#273)', () => {
    const post = step('Post the result and its label');
    // Every `<!--` of the model's escaped: a marker nested in another can't come back out, as a strip could.
    const strip = post.indexOf(`sed -i 's/<!--/\\&lt;!--/g' /tmp/comment.md`);
    expect(strip).toBeGreaterThan(-1);
    expect(post).not.toContain('s#<!-- /?spot-');
    expect(strip).toBeLessThan(post.indexOf('cat /tmp/verified.md >> /tmp/comment.md'));
    // Before the size check, so the whole comment stays under it.
    expect(post.indexOf('cat /tmp/verified.md')).toBeLessThan(post.indexOf('-gt 60000'));
  });

  it('leaves the entry, its table and the report to code, not the model (#273)', () => {
    expect(workflow).toContain("don't write the entry, a table or the report yourself.");
    expect(workflow).not.toContain('- the entry in a ```json block;');
    expect(workflow).not.toContain('a table "field | value | source"');
  });
});

describe('the spot-accept workflow (#273)', () => {
  it('starts from /spot accept, the spot-accepted label, or the check', () => {
    expect(acceptWorkflow).toMatch(/^on:\n {2}issue_comment:\n {4}types: \[created\]\n {2}issues:\n {4}types: \[labeled\]\n {2}workflow_call:\n {4}inputs:\n {6}from_check:\n/m);
    expect(acceptWorkflow).toMatch(/ {6}from_check:\n(?: {8}.*\n)*? {8}type: boolean\n/);
  });

  const acceptIf = squash(acceptWorkflow.match(/^ {4}if: >-\n((?: {6}.*\n)+)/m)?.[1] ?? '');

  it('runs only for the owner, on a checked spot request, never on a pull request', () => {
    const [commentAt, labelAt] = [acceptIf.indexOf("(github.event_name == 'issue_comment'"), acceptIf.indexOf("(github.event_name == 'issues'")];
    expect(acceptIf.slice(0, commentAt).trim()).toBe('inputs.from_check ||');
    expect(commentAt).toBeLessThan(labelAt);
    const [comment, label] = [acceptIf.slice(commentAt, labelAt), acceptIf.slice(labelAt)];
    expect(comment).toContain("github.event_name == 'issue_comment'");
    expect(comment).toContain('!github.event.issue.pull_request');
    expect(comment).toContain("github.event.comment.author_association == 'OWNER'");
    expect(comment).toContain(`(${ACCEPT_MATCH})`);
    // The label's sender, not the issue's author: anyone could have opened the issue.
    expect(label).toContain("github.event.label.name == 'spot-accepted'");
    expect(label).toContain('github.event.sender.login == github.repository_owner');
    for (const part of [comment, label]) {
      expect(part).toContain("contains(github.event.issue.labels.*.name, 'spot-request')");
      expect(part).toContain("contains(github.event.issue.labels.*.name, 'spot-checked')");
    }
    expect(acceptWorkflow).not.toMatch(/MEMBER|COLLABORATOR/);
  });

  it('pins the GitHub App’s token action, with only the permissions it needs', () => {
    const token = stepOf(acceptWorkflow, "Get the GitHub App's token");
    expect(token).toContain('uses: actions/create-github-app-token@acaece7d8da19e4b5d04e168913c70a76932682e # v3.5.0\n');
    // The step's own lines, not the next step's comment.
    const inputs = token.slice(token.indexOf('with:')).split('\n').filter((line) => !line.trim().startsWith('#'));
    expect(inputs.join('\n')).toBe(
      [
        'with:',
        '          app-id: ${{ secrets.SPOT_APP_ID }}',
        '          private-key: ${{ secrets.SPOT_APP_PRIVATE_KEY }}',
        '          permission-contents: write',
        '          permission-pull-requests: write',
      ].join('\n'),
    );
    // The other actions: the same pins as claude.yml and test.yml.
    const others = read('.github/workflows/claude.yml') + read('.github/workflows/test.yml');
    const uses = [...acceptWorkflow.matchAll(/uses: (\S+)( # \S+)?/g)].filter(([, ref]) => !ref!.startsWith('actions/create-github-app-token@'));
    expect(uses.length).toBe(2);
    for (const [line, ref, version] of uses) expect(others, line).toContain(`${ref}${version}`);
    expect(acceptWorkflow).toMatch(/uses: actions\/checkout@\S+ # \S+\n\s+with:\n(\s+.+\n)*?\s+persist-credentials: false\n/);
  });

  it('says so, and fails, when the App’s secrets are missing, before asking for its token', () => {
    const check = stepOf(acceptWorkflow, 'Check the GitHub App is set up');
    expect(check).toContain('if [ -z "$APP_ID" ] || [ -z "$APP_KEY" ]; then');
    expect(check).toContain(`echo "the GitHub App isn't set up: SPOT_APP_ID / SPOT_APP_PRIVATE_KEY" > /tmp/reason`);
    expect(check).toContain('exit 1');
    expect(acceptWorkflow.indexOf('- name: Check the GitHub App is set up')).toBeLessThan(acceptWorkflow.indexOf("- name: Get the GitHub App's token"));
    const said = stepOf(acceptWorkflow, "Say it couldn't open the pull request");
    expect(said).toContain('if: failure()');
    expect(said).toContain('reason="$(head -c 2000 /tmp/reason)"');
  });

  it('takes the entry from the bot’s latest result, checks it again with spot-add, and tests before committing', () => {
    expect(stepOf(acceptWorkflow, 'Read the result comment')).toContain('select(.user.login == "github-actions[bot]" and (.body | contains("<!-- spot-check:result -->")))');
    expect(stepOf(acceptWorkflow, 'Add the spot')).toContain('npm run --silent spot-add -- /tmp/result.md > /tmp/add.txt');
    const order = ['Read the result comment', 'Add the spot', 'Stop if its branch or pull request is there', 'Run the tests', "Get the GitHub App's token", 'Commit and push the branch', 'Open the pull request', 'Link the pull request'];
    const at = order.map((name) => acceptWorkflow.indexOf(`- name: ${name}\n`));
    expect(at.every((x) => x > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // The failure comment says the tests stopped it, and only while they run (#305).
    const tests = stepOf(acceptWorkflow, 'Run the tests');
    expect(tests).toContain('echo "the tests failed with the new spot in the catalogue: the run\'s log names the test" > /tmp/reason\n          npm test\n          rm /tmp/reason');
  });

  it('never makes a second branch or force-pushes: an existing one gets its link and the run stops', () => {
    const existing = stepOf(acceptWorkflow, 'Stop if its branch or pull request is there');
    expect(existing).toContain('gh pr list --repo "$REPO" --head "$BRANCH" --state open');
    expect(existing).toContain('git/matching-refs/heads/$BRANCH');
    expect(existing).toContain('echo "url=$url" >> "$GITHUB_OUTPUT"');
    for (const name of ['Run the tests', "Get the GitHub App's token", 'Commit and push the branch', 'Open the pull request', 'Link the pull request']) {
      expect(stepOf(acceptWorkflow, name), name).toContain("if: steps.existing.outputs.url == ''");
    }
    expect(acceptWorkflow).not.toMatch(/--force|push -f|\+\$BRANCH|\+feat\//);
  });

  it('names the branch once, feat/spot-<id>, as AGENTS.md asks (#310), and every step reads that one name', () => {
    expect(stepOf(acceptWorkflow, 'Add the spot')).toContain('echo "branch=feat/spot-$id" >> "$GITHUB_OUTPUT"');
    for (const name of ['Stop if its branch or pull request is there', 'Commit and push the branch', 'Open the pull request']) {
      expect(stepOf(acceptWorkflow, name), name).toContain('BRANCH: ${{ steps.add.outputs.branch }}');
    }
    expect(stepOf(acceptWorkflow, 'Commit and push the branch')).toContain('git switch -q -c "$BRANCH"');
    expect(stepOf(acceptWorkflow, 'Open the pull request')).toContain('--head "$BRANCH"');
    expect(acceptWorkflow).not.toContain('spot/$ID');
  });

  it('commits as the App’s bot and opens the pull request with its token, in the template’s shape', () => {
    expect(acceptWorkflow).toContain('BOT: powdog-spot-bot[bot]');
    const commit = stepOf(acceptWorkflow, 'Commit and push the branch');
    expect(commit).toContain('GH_TOKEN: ${{ steps.app.outputs.token }}');
    expect(commit).toContain("gh api 'users/powdog-spot-bot%5Bbot%5D' --jq .id");
    expect(commit).toContain('git -c user.name="$BOT" -c user.email="$user_id+$BOT@users.noreply.github.com" commit -q -m "feat: add $name to the spot catalogue (#$ISSUE)"');
    expect(commit).toContain('git push -q "https://x-access-token:$GH_TOKEN@github.com/$REPO.git" "$BRANCH"');
    const pr = stepOf(acceptWorkflow, 'Open the pull request');
    expect(pr).toContain('GH_TOKEN: ${{ steps.app.outputs.token }}');
    expect(pr).toContain("printf '### What and why\\n");
    expect(pr).toContain('**Free budget:**');
    expect(pr).toContain('**Still to verify:**');
    expect(pr).toContain('Closes #%s');
    expect(pr).toContain('--title "feat: add $name to the spot catalogue (#$ISSUE)"');
    const link = stepOf(acceptWorkflow, 'Link the pull request');
    expect(link).toContain('GH_TOKEN: ${{ github.token }}');
    expect(link).toContain('--add-label spot-accepted');
  });

  it('queues in its own group, so it never replaces a pending check, and checks the labels when it runs', () => {
    expect(acceptWorkflow).toMatch(/^ {4}concurrency:\n {6}group: spot-accept-\$\{\{ github\.event\.issue\.number \}\}\n {6}cancel-in-progress: false$/m);
    const still = stepOf(acceptWorkflow, 'Check the request is still checked');
    expect(still).toContain('gh issue view "$ISSUE" --repo "$REPO" --json labels');
    expect(still).toContain('*,spot-checked,*) ;;');
    expect(still).toContain('<!-- spot-check:checking -->');
    // A cancelled check's comment is no dead end: the message names the way out.
    expect(still).toContain('or \\`/spot recheck\\` to finish a cancelled one');
    // Before anything is fetched, written or pushed.
    expect(acceptWorkflow.indexOf('name: Check the request is still checked')).toBeLessThan(acceptWorkflow.indexOf('name: Check the GitHub App is set up'));
  });

  it('says how to retry when a branch is left with no open pull request', () => {
    expect(stepOf(acceptWorkflow, 'Stop if its branch or pull request is there')).toContain('with no open pull request: $url. Delete the branch, then \\`/spot accept\\` again.');
  });

  it('passes no issue or comment text into a script: only through env or files', () => {
    const scripts = scriptsOf(acceptWorkflow);
    expect(scripts.length).toBeGreaterThan(5);
    for (const script of scripts) expect(script).not.toContain('${{');
    expect(acceptWorkflow.match(/github\.event\.comment\.body/g)?.length).toBe(4);
    expect(acceptIf).toContain('github.event.comment.body');
  });
});

describe('the spot-set workflow (#303)', () => {
  const setIf = squash(setWorkflow.match(/^ {4}if: >-\n((?: {6}.*\n)+)/m)?.[1] ?? '');
  const step = (name: string) => stepOf(setWorkflow, name);

  it('starts only from a comment: the owner’s, on a spot request already spot-checked, never on a pull request', () => {
    expect(setWorkflow).toMatch(/^on:\n {2}issue_comment:\n {4}types: \[created\]\n\n/m);
    expect(setIf).toContain("github.event_name == 'issue_comment'");
    expect(setIf).toContain('!github.event.issue.pull_request');
    expect(setIf).toContain("contains(github.event.issue.labels.*.name, 'spot-request')");
    expect(setIf).toContain("contains(github.event.issue.labels.*.name, 'spot-checked')");
    expect(setIf).toContain("github.event.comment.author_association == 'OWNER'");
    expect(setWorkflow).not.toMatch(/MEMBER|COLLABORATOR|CONTRIBUTOR/);
  });

  it('matches `/spot set` then a space or a new line, in any case, never more loosely', () => {
    expect(setIf.trim().endsWith(`(${SET_STARTS})`)).toBe(true);
    expect(setIf.split('github.event.comment.body').length - 1).toBe(3);
    expect(setIf).not.toMatch(/contains\(github\.event\.comment\.body/);
  });

  it('rebuilds what’s left to verify in the very words the check writes, so a set’s comment never differs from a check’s', () => {
    const cli = read('src/cli/spot-set.ts');
    const left = '**Still to verify:** %s. `/spot accept` opens the pull request anyway, or `/spot <notes>` corrects the request.';
    expect(workflow).toContain(`printf '\\n${left}\\n' "$left"`);
    expect(cli).toContain(left.replace('%s', '${left.join(\', \')}').replace(/`/g, '\\`'));
    const done = 'Everything is verified: a pull request opens next.';
    expect(workflow).toContain(`printf '\\n${done}\\n'`);
    expect(cli).toContain(`'${done}'`);
    expect(workflow).toContain(`left="\${left:+$left, }ICON-D2's coverage"`);
    expect(cli).toContain(`["ICON-D2's coverage"]`);
    expect(cli).toContain("const RESULT_MARKER = '<!-- spot-check:result -->';");
    expect(workflow).toContain("printf '\\n<!-- spot-check:result -->\\n'");
  });

  it('checks the set entry against the EAWS region files at the commit spot-check.yml pins', () => {
    const sha = (text: string) => /^ {6}EAWS_REGIONS_SHA: ([0-9a-f]{40})$/m.exec(text)?.[1];
    expect(sha(setWorkflow)).toBeDefined();
    expect(sha(setWorkflow)).toBe(sha(workflow));
    expect(step('Fetch the EAWS region files')).toContain('git fetch -q --depth 1 origin "$EAWS_REGIONS_SHA"');
    expect(setWorkflow.indexOf('name: Fetch the EAWS region files')).toBeLessThan(setWorkflow.indexOf('name: Set the values'));
  });

  it('queues in its own group, never the check’s, and waits rather than cancels', () => {
    expect(setWorkflow).toMatch(/^ {4}concurrency:\n {6}group: spot-set-\$\{\{ github\.event\.issue\.number \}\}\n {6}cancel-in-progress: false$/m);
    expect(setWorkflow).not.toContain('spot-check-${{');
    expect(setWorkflow).not.toMatch(/^concurrency:/m);
  });

  it('refuses while a check is running or was cancelled, and unless still spot-checked, before anything else is fetched', () => {
    const still = step('Check the request is still checked');
    expect(still).toContain('gh issue view "$ISSUE" --repo "$REPO" --json labels');
    expect(still).toContain('*,spot-checked,*) ;;');
    expect(still).toContain('select(.user.login == "github-actions[bot]" and (.body | contains("<!-- spot-check:checking -->")))');
    expect(still).toContain('if [ "$checking" != 0 ]; then echo "a check is running, or one was cancelled:');
    expect(setWorkflow.indexOf('- name: React to the /spot set comment\n')).toBeLessThan(setWorkflow.indexOf('- name: Check the request is still checked\n'));
    expect(setWorkflow.indexOf('- name: Check the request is still checked\n')).toBeLessThan(setWorkflow.indexOf('uses: actions/checkout@'));
    expect(step('React to the /spot set comment')).toContain('-f content=eyes');
  });

  it('uses no model and no Claude token, and pins its actions as the check does', () => {
    expect(setWorkflow).not.toContain('claude-code-action');
    expect(setWorkflow).not.toContain('CLAUDE_CODE_OAUTH_TOKEN');
    const uses = [...setWorkflow.matchAll(/uses: (\S+)( # \S+)?/g)].filter(([, ref]) => ref !== './.github/workflows/spot-accept.yml');
    expect(uses.length).toBe(3);
    for (const [line, ref, version] of uses) expect(workflow + acceptWorkflow, line).toContain(`${ref}${version}`);
    expect(setWorkflow).toMatch(/uses: actions\/checkout@\S+ # \S+\n\s+with:\n(\s+.+\n)*?\s+persist-credentials: false\n/);
    expect(setWorkflow).toMatch(/^ {4}permissions:\n {6}contents: read\n {6}issues: write\n {6}pull-requests: read\n {4}outputs:/m);
  });

  it('edits the last result comment with spot-set’s body, replies, and keeps the label from spot-result', () => {
    expect(step('Read the result comment')).toContain('select(.user.login == "github-actions[bot]" and (.body | contains("<!-- spot-check:result -->")))');
    const set = step('Set the values');
    expect(set).toContain('if ! npm run --silent spot-set -- /tmp/result.md /tmp/set.md --out /tmp/new.md --reply /tmp/reply.md "${open[@]}" > /tmp/set.txt; then cp /tmp/set.txt /tmp/reason; exit 1; fi');
    expect(set).toContain('-gt 60000');
    expect(set).toContain('echo "ready=true" >> "$GITHUB_OUTPUT"');
    const post = step('Post the result');
    expect(post).toContain('COMMENT_ID: ${{ steps.result.outputs.id }}');
    expect(post).toContain('gh api -X PATCH "repos/$REPO/issues/comments/$COMMENT_ID" -F body=@/tmp/new.md');
    expect(post.indexOf('echo "posted=true" >> "$GITHUB_OUTPUT"')).toBeGreaterThan(post.indexOf('-F body=@/tmp/new.md'));
    const reply = step('Post the reply');
    expect(reply).toContain("if: ${{ !cancelled() && steps.post.outputs.posted == 'true' }}");
    expect(reply).toContain('--body-file /tmp/reply.md');
    expect(reply).toContain('actions="$(npm run --silent spot-result -- spot-checked "$current")"');
    const order = ['Read the result comment', 'Read the /spot set comment', 'Find the spot\'s pull request', 'Set the values', 'Post the result', 'Update the pull request', 'Post the reply', 'Say nothing was set'];
    const at = order.map((name) => setWorkflow.indexOf(`- name: ${name}\n`));
    expect(at.every((x) => x > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('says why nothing was set, never after the result is posted', () => {
    const said = step('Say nothing was set');
    expect(said).toContain("if: failure() && steps.post.outputs.posted != 'true'");
    expect(said).toContain('reason="$(head -c 2000 /tmp/reason)"');
    expect(said).toContain('The result is as it was.');
  });

  it('passes no issue or comment text into a script: only through env or files', () => {
    const scripts = scriptsOf(setWorkflow);
    expect(scripts.length).toBeGreaterThan(4);
    for (const script of scripts) expect(script).not.toContain('${{');
    expect([...setWorkflow.matchAll(/^.*github\.event\.comment\.body.*$/gm)].map((m) => m[0].trim()).filter((l) => !setIf.includes(l))).toEqual(['BODY: ${{ github.event.comment.body }}']);
  });

  it('opens the pull request when nothing is left to verify, with only the App’s two secrets', () => {
    expect(setWorkflow).toMatch(/^ {4}outputs:\n {6}ready: \$\{\{ steps\.set\.outputs\.ready \}\}\n/m);
    expect(setWorkflow).toContain(
      [
        '  accept:',
        '    needs: set',
        "    if: needs.set.outputs.ready == 'true' && needs.set.outputs.pr == ''",
        '    permissions:',
        '      contents: read',
        '      issues: write',
        '    uses: ./.github/workflows/spot-accept.yml',
        '    with:',
        '      from_check: true',
        "    # Only the App's two secrets, not every secret the repository has.",
        '    secrets:',
        '      SPOT_APP_ID: ${{ secrets.SPOT_APP_ID }}',
        '      SPOT_APP_PRIVATE_KEY: ${{ secrets.SPOT_APP_PRIVATE_KEY }}',
      ].join('\n'),
    );
    expect(setWorkflow).not.toContain('secrets: inherit');
    // The two for the accept, and the same two for the token that updates an open pull request (#309).
    expect(setWorkflow.match(/secrets\.SPOT_APP_ID\b/g)?.length).toBe(2);
    expect(setWorkflow.match(/secrets\.SPOT_APP_PRIVATE_KEY\b/g)?.length).toBe(2);
    expect(setWorkflow.match(/secrets\./g)?.length).toBe(4);
  });

  it('finds the spot’s open pull request by the branch spot-accept.yml names, and then opens no second one (#309)', () => {
    const find = step("Find the spot's pull request");
    expect(find).toContain('if ! npm run --silent spot-set -- --id-of /tmp/result.md > /tmp/id.txt; then cp /tmp/id.txt /tmp/reason; exit 1; fi');
    expect(find).toContain('branch="feat/spot-$id"');
    expect(acceptWorkflow).toContain('echo "branch=feat/spot-$id" >> "$GITHUB_OUTPUT"');
    expect(find).toContain('gh pr list --repo "$REPO" --head "$branch" --state open');
    expect(step('Set the values')).toContain('if [ -n "$PR" ]; then open=(--pr-open); fi');
    expect(setWorkflow).toMatch(/^ {6}pr: \$\{\{ steps\.pr\.outputs\.number \}\}$/m);
  });

  it('updates an open pull request with the App’s token, after the result, never force-pushed, always saying what happened (#309)', () => {
    const app = step("Get the GitHub App's token");
    expect(app).toContain("if: steps.pr.outputs.number != ''");
    expect(app).toContain('continue-on-error: true');
    expect(setWorkflow.indexOf("- name: Get the GitHub App's token\n")).toBeGreaterThan(setWorkflow.indexOf('- name: Post the result\n'));
    const update = step('Update the pull request');
    expect(update).toContain("if: steps.pr.outputs.number != ''");
    expect(update).toContain('GH_TOKEN: ${{ steps.app.outputs.token }}');
    expect(update).toContain('"$GITHUB_WORKSPACE/src/cli/spot-set.ts" --branch /tmp/set.md "$ID"');
    expect(update).toContain('git -c user.name="$BOT" -c user.email="$user_id+$BOT@users.noreply.github.com" commit -q -m "fix: correct $fields of $name (#$ISSUE)"');
    expect(update).toContain('git push -q "$remote" "HEAD:refs/heads/$BRANCH" || not_updated');
    expect(update).toContain('gh pr comment "$PR" --repo "$REPO" --body-file /tmp/pr-comment.md');
    expect(update).toContain('🔁 Pull request #%s updated: %s.');
    expect(update).not.toContain('exit 1');
    expect(setWorkflow).not.toMatch(/--force|push -f|\+HEAD|\+refs/);
    expect(step('Post the reply')).toContain('if [ "$UPDATE" = failure ]; then');
  });
});

describe('the review of the spot bot’s pull requests (#273)', () => {
  it('lets the review run on the GitHub App’s pull requests', () => {
    const review = read('.github/workflows/claude-review.yml');
    const step = review.slice(review.indexOf('- name: Review\n'));
    expect(step).toMatch(/\n {8}with:\n(?: {10}.*\n)*? {10}allowed_bots: powdog-spot-bot\[bot\]\n/);
  });
});
