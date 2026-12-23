// `npm run spot-add -- <comment-body-file>`: a checked spot request's entry into the catalogue (#273, ADR 0022).
// Reads the verified entry from the bot's result comment (`entryFromComment`: the ```json block after its marker,
// the owner's edits included), checks it again against today's config/spots.json (the schema, then
// `checkNewSpot`: no problems, not a duplicate), and writes it in the file's own layout after the last spot of
// its country; config/models.json gets it in ICON-D2's `notAt` when the comment says ICON-D2 has no data there.
// Prints the new spot's id; exit 1 with the reason. Reads and writes config/ in the current folder.

import { readFileSync, writeFileSync } from 'node:fs';
import { type ModelsFile, addIconD2Gap, addSpot, formatModels, formatSpots } from '../core/catalogue-format.ts';
import { DEFAULT_SPOT_CHECK, checkNewSpot } from '../core/spot-check.ts';
import { entryFromComment } from '../core/spot-verify.ts';
import type { Catalogue, Spot } from '../core/spots.ts';
import { schemaErrors } from './spot-files.ts';

const SPOTS = 'config/spots.json';
const MODELS = 'config/models.json';

/** The new id, or why it can't be added; never the comment's own text. */
function add(bodyFile: string | undefined): { id: string } | { error: string } {
  if (!bodyFile) return { error: 'usage: npm run spot-add -- <comment-body-file>' };
  let body: string;
  try {
    body = readFileSync(bodyFile, 'utf8');
  } catch {
    return { error: `${bodyFile}: can't be read` };
  }
  const read = entryFromComment(body);
  if ('error' in read) return read;
  const errors = schemaErrors(read.entry);
  if (errors.length) return { error: `the entry doesn't match config/spots.schema.json: ${errors.join('; ')}` };
  const entry = read.entry as Spot;
  const catalogue = JSON.parse(readFileSync(SPOTS, 'utf8')) as Catalogue;
  const check = checkNewSpot(catalogue, entry);
  if (check.problems.length) return { error: `the catalogue's checks fail: ${check.problems.join('; ')}` };
  if (check.duplicate) {
    const same = [...check.sameName.map((s) => s.id), ...check.near.filter((s) => s.km <= DEFAULT_SPOT_CHECK.duplicateWithinKm).map((s) => s.id)];
    return { error: `already in the catalogue: ${[...new Set(same)].join(', ')}` };
  }
  const added = addSpot(catalogue, entry);
  writeFileSync(SPOTS, formatSpots(added));
  if (read.iconD2 === false) writeFileSync(MODELS, formatModels(addIconD2Gap(JSON.parse(readFileSync(MODELS, 'utf8')) as ModelsFile, entry.id, added)));
  return { id: entry.id };
}

const result = add(process.argv[2]);
if ('error' in result) {
  console.log(result.error);
  process.exitCode = 1;
} else {
  console.log(result.id);
}
