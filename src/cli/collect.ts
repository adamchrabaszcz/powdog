// `npm run collect`: one collector run (#76, ADR 0012). A dry run by default: fetches, scores and says
// what it would send. With `--post` it signs and sends the run to the app's address (config/app.json,
// or INGEST_URL) with INGEST_KEY (the
// scheduled workflow); with `--ensemble` it reads plan ahead's ensemble at any
// hour (#180). The Node-only part; the work is in src/collector, on web-standard APIs.

import catalogue from '../../config/spots.json' with { type: 'json' };
import { collect, send } from '../collector/collect.ts';
import { ingestUrl } from '../core/app-address.ts';
import { coverageLines } from '../core/coverage.ts';
import { statusLine, topKnown } from '../core/lift-status.ts';
import { DEFAULT_SCORING } from '../core/scoring/index.ts';
import type { Catalogue } from '../core/spots.ts';

const { spots } = catalogue as Catalogue;
const post = process.argv.includes('--post');
// `--ensemble`: read plan ahead's ensemble whatever the hour (#180), for a run started by hand.
const ensemble = process.argv.includes('--ensemble');

// Any failure throws: Node exits non-zero, the workflow run fails and nothing is sent.
const run = await collect(fetch, new Date(), spots, {}, { ensemble });
const scores = Object.values(run.ranking).reduce((n, byDate) => n + Object.values(byDate).flat().length, 0);
const size = new TextEncoder().encode(JSON.stringify(run)).byteLength;
console.log(`run ${run.runAt}: ${run.history.length} of ${spots.length} spots, ${scores} scores, ${(size / 1024).toFixed(0)} kB`);
for (const c of coverageLines(run.coverage ?? [], run.spotNames, DEFAULT_SCORING.daytime.timeZone)) console.log(`  coverage: ${c}`);
// What's open at each resort (#252), and the mapped ones whose top lifts aren't known (no heights, no names).
const open = run.liftStatus ?? {};
for (const [id, st] of Object.entries(open)) console.log(`  lifts: ${statusLine(run.spotNames[id] ?? id, st)}`);
const noTop = spots.filter((s) => s.liftradar && (!open[s.id] || !topKnown(open[s.id]!))).map((s) => `${s.name}${open[s.id] ? '' : ' (no status)'}`);
if (noTop.length) console.log(`  no top lifts known: ${noTop.join(', ')}`);
for (const p of run.problems.slice(0, 20)) console.log(`  problem: ${p}`);
if (run.problems.length > 20) console.log(`  … and ${run.problems.length - 20} more problems`);

if (!post) {
  console.log('dry run: nothing sent (add --post to send it)');
} else {
  // The app's own address (config/app.json, #257) unless INGEST_URL names another.
  const url = ingestUrl(process.env.INGEST_URL);
  const key = process.env.INGEST_KEY;
  if (!key) throw new Error('--post needs INGEST_KEY');
  const res = await send(fetch, url, key, run, new Date());
  console.log(`ingest: HTTP ${res.status} ${res.text}`);
  if (!res.ok) process.exitCode = 1;
}
