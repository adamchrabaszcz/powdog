-- What users say about a tours loop (#365, ADR 0026): ridden it (✓) or a problem with it (⚑). A loop is known by its
-- spot, mode and name (names carry across rebuilds by line, #443), and each mark keeps the descent the browser drew,
-- so a later build can tell whether a mark is about its own loop (#461). Personal data (ADR 0009): scoped by user,
-- deleted with the account; others only ever see counts. One ridden mark and one problem per user per loop.
-- A mark is reserved in one statement that checks the day's limits, so requests at once can't pass them together.
CREATE TABLE loop_marks (
  id TEXT PRIMARY KEY, -- a random UUID
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  spot TEXT NOT NULL, -- a catalogue spot's id
  mode TEXT NOT NULL, -- 'split' | 'lift'
  loop TEXT NOT NULL, -- the loop's name in the build the browser had
  kind TEXT NOT NULL, -- 'ridden' | 'problem'
  reason TEXT, -- a problem's reason, from the fixed list; NULL for ridden
  note TEXT, -- a problem's note as typed, up to 300 characters; shown to the admin only
  month TEXT, -- when they rode it, YYYY-MM, optional; shown to the user only
  line TEXT NOT NULL, -- the loop's descent as JSON [[lon, lat], …], simplified, 5 decimals
  created_at TEXT NOT NULL, -- ISO UTC; a problem sent again starts again
  closed_at TEXT -- ISO UTC, once the admin marked a problem done; NULL while open
);

-- One ridden mark and one problem per user per loop: a second replaces the first.
CREATE UNIQUE INDEX loop_marks_one ON loop_marks (user_id, spot, mode, loop, kind);
-- The map reads a spot's counts.
CREATE INDEX loop_marks_spot ON loop_marks (spot, mode, loop);
-- The limits count a user's marks since the UTC day began, and everyone's: one index for each.
CREATE INDEX loop_marks_user_created ON loop_marks (user_id, created_at);
CREATE INDEX loop_marks_created ON loop_marks (created_at);
