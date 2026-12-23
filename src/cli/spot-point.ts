// `npm run spot-point -- <issue.json>`: the point a spot request gives (#272, ADR 0021), read by code from
// the issue's "Coordinates" section (src/core/spot-point.ts). Prints {"lat":…,"lon":…}, or {"point":null}
// when there's none to read and the bot searches by the name. The workflow writes it to /tmp/point.json.

import { readFileSync } from 'node:fs';
import { coordinatesSection, pointFrom } from '../core/spot-point.ts';

function readBody(path: string | undefined): { body: unknown } | { error: string } {
  if (!path) return { error: 'usage: npm run spot-point -- <issue.json> (gh issue view --json body)' };
  try {
    return { body: (JSON.parse(readFileSync(path, 'utf8')) as { body?: unknown }).body };
  } catch {
    // Never the parser's message: it quotes the file's text, someone else's.
    return { error: `${path}: not valid JSON` };
  }
}

const read = readBody(process.argv[2]);
if ('error' in read) {
  console.error(read.error);
  process.exitCode = 1;
} else {
  const point = typeof read.body === 'string' ? pointFrom(coordinatesSection(read.body)) : null;
  console.log(JSON.stringify(point ?? { point: null }));
}
