// The phone page's last screen (#150): data problems, model coverage, a link to how it works.
// Plain TypeScript, no I/O.

import { coverageLines } from '../core/coverage.ts';
import type { LatestView } from '../core/serve.ts';
import { ZONE, esc, logo, where } from './html.ts';

/** Where "How it works" leads. */
const README = 'https://github.com/adamchrabaszcz/powdog#readme';

/** A list that opens in place; a plain line when there's nothing in it. */
function openable(title: string, items: string[], empty: string): string {
  if (!items.length) return `<p class="row">${empty}</p>`;
  return `<details class="row"><summary>${title} <span class="muted">${items.length}</span></summary><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></details>`;
}

export function moreScreen(v: LatestView): string {
  const coverage = coverageLines(v.coverage ?? [], v.spotNames, ZONE);
  return `<section class="screen" id="more" aria-label="More"><div class="content">
${where('More')}<div class="card list">${openable('Data problems', v.problems.slice(0, 40), 'No data problems')}${openable('Model coverage', coverage, 'Every model covers every spot')}</div>
<p class="about">${logo(28)}<span>powdog · <a href="${README}">How it works</a></span></p>
</div></section>`;
}
