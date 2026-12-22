-- Requests for access from the public form at /ask (#270, ADR 0020). Personal data (ADR 0009): the email
-- and when it asked, kept only until the admin decides; accepted or turned down, the row is deleted. One per
-- email: asking again changes nothing.
CREATE TABLE access_requests (
  id TEXT PRIMARY KEY, -- a random UUID, the admin's buttons name it instead of the email
  email TEXT NOT NULL UNIQUE, -- trimmed and lowercased (`src/core/access-request.ts`)
  created_at TEXT NOT NULL -- ISO UTC
);
