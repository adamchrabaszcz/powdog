// A made-up shared run for the store's tests, in core and in the Worker.

import type { SharedRun } from './store.ts';

export const run = (runAt: string, over: Partial<SharedRun> = {}): SharedRun => ({
  runAt,
  ranking: { lift: {}, splitboard: {}, dog: {}, piste: {} },
  spotNames: { praded: 'Praděd' },
  problems: [],
  history: [{ spotId: 'praded', gz: 'AAEC' }],
  ...over,
});
