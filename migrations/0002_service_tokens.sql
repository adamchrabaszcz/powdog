-- Access service tokens that act for a user, read-only (#25): the menu bar's token carries no email, only
-- its Client ID (Access's `common_name`). An unknown token gets nothing; deleting the user removes it.
CREATE TABLE service_tokens (
  client_id TEXT PRIMARY KEY, -- as Access sends it, e.g. "abc123.access"
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  label TEXT NOT NULL, -- e.g. "menu bar"
  created_at TEXT NOT NULL -- ISO UTC
);
