-- Spots a user suggested from the app (#274, ADR 0023): which "Spot request" issue the Worker filed for them, so
-- More lists them as links (the status lives on GitHub) and the limits count them. Personal data (ADR 0009):
-- scoped by user, deleted with the account. The name they credited on the issue is never stored.
CREATE TABLE spot_suggestions (
  id TEXT PRIMARY KEY, -- a random UUID
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  issue_number INTEGER NOT NULL,
  spot_name TEXT NOT NULL, -- as the user typed it, on one line
  created_at TEXT NOT NULL -- ISO UTC
);

-- The limits count a user's suggestions since the UTC day began, and everyone's: one index for each.
CREATE INDEX spot_suggestions_user_created ON spot_suggestions (user_id, created_at);
CREATE INDEX spot_suggestions_created ON spot_suggestions (created_at);
