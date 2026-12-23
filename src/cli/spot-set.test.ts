import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { formatSpots } from '../core/catalogue-format.ts';
import { ENTRY_MARKER, SOURCES_END, SOURCES_START, applyFindings, entryBlock, entryFromComment, iconD2Marker, sourceTable } from '../core/spot-verify.ts';
import { sourced } from '../core/spot-verify/finding.ts';
import type { Spot } from '../core/spots.ts';

// `npm run spot-set` (#303, ADR 0022), run with Node in a folder of its own, on a made-up result comment. Here, not
// in src/core, as it runs the command line (ADR 0010). No region files in that folder: spot-check's region line
// says "not checked", which the result doesn't depend on.

const SCRIPT = new URL('../../src/cli/spot-set.ts', import.meta.url).pathname;
const RESULT_MARKER = '<!-- spot-check:result -->';

// A made-up touring hill in the Swiss Alps, far from every catalogue spot, as the verifiers left it.
const proposed: Spot = {
  id: 'example-peak',
  name: 'Example Peak',
  country: 'CH',
  range: 'Example Alps',
  lat: 46.5,
  lon: 8.0,
  topElevationM: 2400,
  baseElevationM: 1500,
  lifts: false,
  avalanche: { feed: 'CH', region: 'CH-42' },
  dogs: 'unknown',
  ground: 'mixed',
  exposure: ['N'],
  webcams: [],
};
const verified = applyFindings(
  proposed,
  [
    sourced('avalanche', { feed: 'CH', region: 'CH-42' }, 'https://example.com/bulletin', 'named in the bulletin'),
    sourced('baseElevationM', 1450, 'https://www.openstreetmap.org/node/1', 'parking', true),
    sourced('exposure', ['flat'], 'Open-Meteo elevation', 'no slope'),
    sourced('ground', 'grassy', 'OpenStreetMap land cover', '10% grass', true),
    sourced('dogs', 'unknown', 'no dog rule known for this place'),
  ],
  { weakFields: ['baseElevationM', 'exposure', 'ground'] },
);

/** The sources file spot-verify writes: the entry block, then the table. */
const sources = (covered: boolean | null) => `${entryBlock(verified.entry)}\n\n${sourceTable(verified, { covered, source: 'https://api.open-meteo.com/v1/forecast?x', note: 'ICON-D2 at the point' })}\n`;
/** The model's part, its own marker escaped as the workflow does. */
const MODEL = '✅ Looks good: Example Peak, placed by its coordinates.\n\n&lt;!-- spot-verify:entry --> from the model\n';
/** A result comment as the spot-check workflow posts it. */
const result = (covered: boolean | null = true) =>
  `${MODEL}\n${sources(covered)}\n### spot-check\n\n- old report\n\nResult: ok\n\n**Still to verify:** baseElevationM, exposure, ground. \`/spot accept\` opens the pull request anyway, or \`/spot <notes>\` corrects the request.\n\n${RESULT_MARKER}\n`;

function node(dir: string, args: string[]): { code: number; out: string } {
  try {
    return { code: 0, out: execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', SCRIPT, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], cwd: dir }).trim() };
  } catch (e) {
    return { code: (e as { status: number }).status, out: String((e as { stdout: string }).stdout).trim() };
  }
}

/** spot-set on a result comment and a set comment: its exit, what it printed, and the new body and reply when written. */
function setOn(comment: string, setBody: string): { code: number; out: string; body: string | null; reply: string | null } {
  const dir = mkdtempSync(`${tmpdir()}/spot-set-`);
  writeFileSync(`${dir}/result.md`, comment);
  writeFileSync(`${dir}/set.md`, setBody);
  const r = node(dir, ['result.md', 'set.md', '--out', 'new.md', '--reply', 'reply.md']);
  const read = (f: string) => {
    try {
      return readFileSync(`${dir}/${f}`, 'utf8');
    } catch {
      return null;
    }
  };
  return { ...r, body: read('new.md'), reply: read('reply.md') };
}

describe('npm run spot-set on the result comment (#303)', () => {
  it('sets the values on the entry, its verify and its rows, keeps the model’s part, and says it’s ready', () => {
    const r = setOn(result(), '/spot set base=1500 m ground=Mixed exposure=north west');
    expect([r.code, r.out]).toEqual([0, 'ready']);
    const body = r.body!;
    // The model's part byte for byte, its escaped marker too.
    expect(body.startsWith(`${MODEL}\n${ENTRY_MARKER}`)).toBe(true);
    const read = entryFromComment(body);
    expect(read).toEqual({ entry: { ...verified.entry, baseElevationM: 1500, ground: 'mixed', exposure: ['N', 'W'], verify: undefined }, iconD2: true });
    expect('verify' in (read as { entry: object }).entry).toBe(false);
    expect(body).toContain('| ground | "mixed" | owner (/spot set) | [OSM map](');
    expect(body).toContain('| exposure | ["N","W"] | owner (/spot set) | [topo map](');
    expect(body).toContain('| baseElevationM | 1500 | owner (/spot set) | [OSM map](');
    // Every marker once, in the order the accept step and the recheck read them; the result's marker last.
    const order = [ENTRY_MARKER, SOURCES_START, iconD2Marker(true), SOURCES_END, '### spot-check', 'Result: ok', 'Everything is verified: a pull request opens next.', RESULT_MARKER];
    const at = order.map((m) => body.indexOf(m));
    expect(at.every((x) => x > -1)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    for (const m of [SOURCES_START, SOURCES_END, RESULT_MARKER]) expect(body.split(m).length, m).toBe(2);
    expect(body.endsWith(`${RESULT_MARKER}\n`)).toBe(true);
    // The old report is gone, a fresh one in its place.
    expect(body).not.toContain('- old report');
    expect(body).not.toContain('**Still to verify:**');
    expect(r.reply).toBe('✏️ Set by `/spot set`, no model:\n- baseElevationM: 1500 (from `1500 m`)\n- ground: mixed (from `Mixed`)\n- exposure: ["N","W"] (from `north west`)\n\nEverything is verified: a pull request opens next.\n');
  });

  it('lists what’s left to verify, ICON-D2’s coverage too when unknown, and isn’t ready', () => {
    const r = setOn(result(null), '/spot set ground=mixed');
    expect([r.code, r.out]).toEqual([0, 'not ready']);
    expect(r.body).toContain("**Still to verify:** baseElevationM, exposure, ICON-D2's coverage. `/spot accept` opens the pull request anyway, or `/spot <notes>` corrects the request.");
    expect(r.reply).toContain('- ground: mixed (from `mixed`)');
    expect(r.reply).toContain("**Still to verify:** baseElevationM, exposure, ICON-D2's coverage.");
    expect(entryFromComment(r.body!)).toMatchObject({ iconD2: null });
  });

  it('refuses a value it can’t tell, with the allowed ones, and writes nothing', () => {
    const r = setOn(result(), '/spot set ground=forest dogs=leash');
    expect(r).toEqual({ code: 1, out: "ground: `forest` isn't one of grassy, mixed, rocky, glacier; e.g. `ground=mixed`", body: null, reply: null });
  });

  it('refuses values that make the entry fail spot-check, and writes nothing', () => {
    const r = setOn(result(), '/spot set base=2500');
    expect(r).toEqual({ code: 1, out: "with these values the entry doesn't pass spot-check (invalid): example-peak: base elevation 2500 m is not below top 2400 m", body: null, reply: null });
  });

  it('refuses a new point, which only a check sources again, and writes nothing', () => {
    // Set, a moved point would keep the old point's avalanche region and ICON-D2 coverage as verified, and a
    // ready result would open a pull request with them.
    const moved = setOn(result(), '/spot set base=1500 m ground=Mixed exposure=north west lat=50.794 lon=15.513');
    expect([moved.code, moved.body, moved.reply]).toEqual([1, null, null]);
    expect(moved.out).toContain("`lat` can't be set: a new point needs every field sourced there again: `/spot <lat, lon>` checks the request at it");
    expect(moved.out).toContain("`lon` can't be set");
  });

  it('refuses a result with no entry, and a usage line without its files', () => {
    expect(setOn('⚠️ The check failed.', '/spot set ground=mixed')).toMatchObject({ code: 1, out: 'the comment has no verified entry (its marker is missing)', body: null });
    expect(node(mkdtempSync(`${tmpdir()}/spot-set-`), [])).toEqual({ code: 1, out: expect.stringMatching(/^usage: npm run spot-set/) });
  });
});

/** spot-set --recheck on spot-verify's files and the earlier set comments: its exit, and both files after. */
function recheck(sets: string, sourcesText = sources(true)): { code: number; entry: Spot; sources: string } {
  const dir = mkdtempSync(`${tmpdir()}/spot-set-`);
  writeFileSync(`${dir}/spot.json`, `${JSON.stringify(verified.entry, null, 2)}\n`);
  writeFileSync(`${dir}/sources.md`, sourcesText);
  writeFileSync(`${dir}/sets.jsonl`, sets);
  const r = node(dir, ['--recheck', 'spot.json', 'sources.md', 'sets.jsonl']);
  return { code: r.code, entry: JSON.parse(readFileSync(`${dir}/spot.json`, 'utf8')) as Spot, sources: readFileSync(`${dir}/sources.md`, 'utf8') };
}

describe('npm run spot-set --recheck (#303)', () => {
  it('applies the owner’s earlier sets after the verifiers, oldest first, a later value winning', () => {
    const r = recheck([JSON.stringify('/spot set ground=rocky dogs=leash'), JSON.stringify('/spot set\nground=Mixed')].join('\n'));
    expect(r.code).toBe(0);
    expect(r.entry).toMatchObject({ ground: 'mixed', dogs: 'leash', verify: ['baseElevationM', 'exposure'] });
    expect(r.sources).toContain('| ground | "mixed" | owner (/spot set) | [OSM map](');
    expect(r.sources).toContain('| dogs | "leash" | owner (/spot set) | [OSM map](');
    // The sources' entry block is the new entry, its markers kept for the comment.
    expect(entryFromComment(r.sources)).toEqual({ entry: r.entry, iconD2: true });
    for (const m of [ENTRY_MARKER, SOURCES_START, iconD2Marker(true), SOURCES_END]) expect(r.sources.split(m).length, m).toBe(2);
  });

  it('skips a refused value with a line in the sources, never failing, and sets the rest', () => {
    const r = recheck([JSON.stringify('/spot set colour=blue ground=mixed'), 'not json', JSON.stringify('/spot set dogs=sometimes')].join('\n'));
    expect(r.code).toBe(0);
    expect(r.entry).toMatchObject({ ground: 'mixed', dogs: 'unknown' });
    expect(r.sources).toMatch(/\n\nSkipped from an earlier `\/spot set`: a comment that couldn’t be read\n\nSkipped from an earlier `\/spot set`: `colour` isn't a field: /);
    expect(r.sources).toContain("Skipped from an earlier `/spot set`: dogs: `sometimes` isn't one of allowed, leash, banned, unknown; e.g. `dogs=leash`\n");
    // The notes come after the table, outside the part the pull request takes.
    expect(r.sources.indexOf('Skipped')).toBeGreaterThan(r.sources.indexOf(SOURCES_END));
  });

  it('changes nothing with no earlier sets', () => {
    const r = recheck('');
    expect(r.entry).toEqual(verified.entry);
    expect(r.sources).toBe(sources(true));
  });
});

describe('npm run spot-set --id-of and --pr-open (#309)', () => {
  it('prints the result’s entry id, for the workflow to find the spot’s pull request; a result without one fails', () => {
    const dir = mkdtempSync(`${tmpdir()}/spot-set-`);
    writeFileSync(`${dir}/result.md`, result());
    writeFileSync(`${dir}/empty.md`, 'no entry here');
    expect(node(dir, ['--id-of', 'result.md'])).toEqual({ code: 0, out: 'example-peak' });
    expect(node(dir, ['--id-of', 'empty.md']).code).toBe(1);
  });

  it('with the pull request open, the reply names no pull request to open; the result comment is the same', () => {
    const dir = mkdtempSync(`${tmpdir()}/spot-set-`);
    writeFileSync(`${dir}/result.md`, result());
    writeFileSync(`${dir}/set.md`, '/spot set ground=mixed');
    const open = node(dir, ['result.md', 'set.md', '--out', 'open.md', '--reply', 'open-reply.md', '--pr-open']);
    const plain = setOn(result(), '/spot set ground=mixed');
    expect([open.code, open.out]).toEqual([0, 'not ready']);
    const reply = readFileSync(`${dir}/open-reply.md`, 'utf8');
    expect(reply.trimEnd().split('\n').at(-1)).toBe('**Still to verify:** baseElevationM, exposure.');
    expect(reply).not.toContain('opens the pull request');
    expect(readFileSync(`${dir}/open.md`, 'utf8')).toBe(plain.body);
  });
});

/** spot-set --branch in a checkout of the spot's pull request: its exit, what it printed and config/spots.json after. */
function onBranch(setBody: string, id = 'example-peak', entry: Spot = { ...verified.entry, ground: 'rocky' }): { code: number; out: string; before: string; after: string } {
  const dir = mkdtempSync(`${tmpdir()}/spot-set-`);
  mkdirSync(`${dir}/config`);
  // A made-up catalogue in the file's own layout, the spot from the pull request (hand-edited to rocky) among others.
  const before = formatSpots({ spots: [{ ...entry, id: 'other-hill', name: 'Other Hill' }, entry] });
  writeFileSync(`${dir}/config/spots.json`, before);
  writeFileSync(`${dir}/set.md`, setBody);
  const r = node(dir, ['--branch', 'set.md', id]);
  return { ...r, before, after: readFileSync(`${dir}/config/spots.json`, 'utf8') };
}

describe('npm run spot-set --branch (#309)', () => {
  it('sets the values on the pull request’s own entry, its other hand edits kept, the spot where it was', () => {
    const r = onBranch('/spot set dogs=on leash exposure=north west');
    expect([r.code, r.out]).toEqual([0, 'dogs, exposure']);
    const spots = (JSON.parse(r.after) as { spots: Spot[] }).spots;
    expect(spots.map((s) => s.id)).toEqual(['other-hill', 'example-peak']);
    // ground stays the pull request's rocky, not the result's: only the set fields change.
    expect(spots[1]).toMatchObject({ dogs: 'leash', exposure: ['N', 'W'], ground: 'rocky' });
    expect(spots[1]!.verify ?? []).not.toContain('exposure');
    expect(spots[0]).toEqual((JSON.parse(r.before) as { spots: Spot[] }).spots[0]);
    expect(r.after).toBe(formatSpots(JSON.parse(r.after) as { spots: Spot[] }));
  });

  it('refuses a value it can’t tell, a spot the branch hasn’t got, and writes nothing', () => {
    const bad = onBranch('/spot set ground=forest');
    expect([bad.code, bad.after]).toEqual([1, bad.before]);
    expect(bad.out).toContain("ground: `forest` isn't one of");
    const missing = onBranch('/spot set ground=mixed', 'elsewhere');
    expect([missing.code, missing.out, missing.after]).toEqual([1, "the pull request's config/spots.json has no spot `elsewhere`", missing.before]);
  });
});
