-- The first schema (#62, ADR 0005, 0009, 0012). Applied with `wrangler d1 migrations apply`.

-- One row per stored collector run. The Worker stores a run only if its time is later than every row
-- here, so a replayed or older run writes nothing (ADR 0012).
CREATE TABLE runs (
  run_at TEXT PRIMARY KEY -- ISO UTC
);

-- The lean forecast per spot and run (ADR 0005): gzip-compressed JSON, built by the collector.
CREATE TABLE forecast_history (
  run_at TEXT NOT NULL REFERENCES runs (run_at),
  spot_id TEXT NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (run_at, spot_id)
);

-- Personal data (ADR 0009): every personal table is keyed by user.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  -- The home base, rounded to 2 decimals (about 1 km); null when not set.
  home_lat REAL,
  home_lon REAL,
  created_at TEXT NOT NULL -- ISO UTC
);

CREATE TABLE favourites (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  spot_id TEXT NOT NULL,
  PRIMARY KEY (user_id, spot_id)
);
