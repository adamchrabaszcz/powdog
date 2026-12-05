// The Cloudflare store (#62): D1 keeps the runs and their lean forecast history, KV the latest run
// for fast reads. Implements the core `Store` (ADR 0010).

import { type LatestRun, type SharedRun, type Store, runTime, withCarriedPlanAhead, withoutHistory } from '../core/store.ts';

export const LATEST_KEY = 'latest';

// Inserts the run only if it is later than every stored run: D1 is consistent, KV reads can lag.
const INSERT_RUN = "INSERT INTO runs (run_at) SELECT ?1 WHERE ?1 > (SELECT COALESCE(MAX(run_at), '') FROM runs)";
// A history row only for the run just stored; on a duplicate of the latest run its rows already exist.
// Only that key conflict is skipped: OR IGNORE would also drop a broken row silently.
const INSERT_ROW =
  'INSERT INTO forecast_history (run_at, spot_id, data) SELECT ?1, ?2, ?3 WHERE (SELECT MAX(run_at) FROM runs) = ?1 ON CONFLICT (run_at, spot_id) DO NOTHING';
const LATEST_RUN_AT = 'SELECT MAX(run_at) AS run_at FROM runs';

const fromBase64 = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

/**
 * One batch is one transaction, so a run and its history rows are stored together or not at all. KV is
 * written after D1. If that write fails, sending the same run again writes it: a duplicate of the latest
 * run adds no rows and writes KV only when KV doesn't hold that run yet, so a replay changes nothing.
 */
export function cloudflareStore(db: D1Database, kv: KVNamespace, now = () => Date.now()): Store {
  const latest = () => kv.get<LatestRun>(LATEST_KEY, 'json');
  return {
    async store(run: SharedRun) {
      const runAt = runTime(run.runAt, now());
      const [inserted] = await db.batch([
        db.prepare(INSERT_RUN).bind(runAt),
        ...run.history.map((row) => db.prepare(INSERT_ROW).bind(runAt, row.spotId, fromBase64(row.gz))),
      ]);
      const stored = inserted!.meta.changes === 1;
      const previous = await latest();
      if (!stored) {
        const inD1 = await db.prepare(LATEST_RUN_AT).first<{ run_at: string | null }>();
        if (inD1?.run_at !== runAt || previous?.runAt === runAt) return 'not-newer';
      }
      // Plan ahead comes once a day (#144): a run without it keeps the one KV holds.
      await kv.put(LATEST_KEY, JSON.stringify(withCarriedPlanAhead(withoutHistory({ ...run, runAt }), previous)));
      return stored ? 'stored' : 'not-newer';
    },
    latest,
  };
}
