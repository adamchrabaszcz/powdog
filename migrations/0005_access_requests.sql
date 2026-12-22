-- Requests for access from the public form at /ask (#270, ADR 0020). Personal data (ADR 0009): the email
-- and when it asked, kept only until the admin decides; accepted or turned down, the row is deleted. One per
-- email: asking again changes nothing.
CREATE TABLE access_requests (
  id TEXT PRIMARY KEY, -- a random UUID, the admin's buttons name it instead of the email
  email TEXT NOT NULL UNIQUE, -- trimmed and lowercased (`src/core/access-request.ts`)
  created_at TEXT NOT NULL -- ISO UTC
);

-- One row while an accept runs, so two accepts never interleave the Access group's read-add-write and lose an
-- email (ADR 0020). Its holder's random token releases it; a row past its expiry (a crashed run) is taken over.
CREATE TABLE access_lock (
  name TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  taken_at TEXT NOT NULL -- ISO UTC
);
