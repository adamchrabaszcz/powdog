// `npm run spot-result -- <new label> [comma-separated current labels]`: what the spot request bot's post step
// does with a check's label (#289, ADR 0021, src/core/spot-result.ts). Prints
// {"remove":[…],"add":"…"|null,"close":"duplicate"|null,"reopenNote":true|false}; exit 1 for a label that
// isn't a result label.

import { resultActions } from '../core/spot-result.ts';

const [newLabel, current = ''] = process.argv.slice(2);
if (!newLabel) {
  console.error('usage: npm run spot-result -- <new label> [comma-separated current labels]');
  process.exitCode = 1;
} else {
  try {
    const labels = current.split(',').map((label) => label.trim()).filter(Boolean);
    console.log(JSON.stringify(resultActions(newLabel, labels)));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
