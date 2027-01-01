-- What users say about a tours loop (#365, ADR 0026): ridden it (✓) or a problem with it (⚑). A loop is known by its
-- spot, mode and name (names carry across rebuilds by line, #443), and each mark keeps the descent the browser drew,
-- so a later build can tell whether a mark is about its own loop (#461). Personal data (ADR 0009): scoped by user,
-- deleted with the account; others only ever see counts. One ridden mark and one problem per user per loop.
CREATE TABLE loop_marks (
  id TEXT PRIMARY KEY, -- a random UUID
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  spot TEXT NOT NULL, -- a catalogue spot's id
  mode TEXT NOT NULL, -- 'split' | 'lift'
  loop TEXT NOT NULL, -- the loop's name in the build the browser had
  kind TEXT NOT NULL, -- 'ridden' | 'problem'
  reason TEXT, -- a problem's reason, from the fixed list; NULL for ridden
  note TEXT, -- a problem's note as typed, up to 300 characters, until the admin closes it; shown to the admin only
  month TEXT, -- when they rode it, YYYY-MM, optional; shown to the user only
  line TEXT NOT NULL, -- the loop's descent as JSON [[lon, lat], …], simplified, 5 decimals
  created_at TEXT NOT NULL, -- ISO UTC, set again by every write; a problem sent again starts again
  closed_at TEXT -- ISO UTC, once the admin marked a problem done; NULL while open
);

-- One ridden mark and one problem per user per loop: a second replaces the first.
CREATE UNIQUE INDEX loop_marks_one ON loop_marks (user_id, spot, mode, loop, kind);
-- The map reads a spot's counts.
CREATE INDEX loop_marks_spot ON loop_marks (spot, mode, loop);

-- How many marks each user set per UTC day, for the limits: every set (new or replacing) adds one, an undo takes
-- none away, so undoing and sending again can't get round them. Personal data, deleted with the account. Old days'
-- rows stay: one small row per user per day they marked.
CREATE TABLE loop_mark_counts (
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  day TEXT NOT NULL, -- YYYY-MM-DD, UTC
  n INTEGER NOT NULL,
  PRIMARY KEY (user_id, day)
);
-- Everyone's count for a day.
CREATE INDEX loop_mark_counts_day ON loop_mark_counts (day);

-- The counter is raised by the mark's own write, in the same statement: the write is one conditional
-- INSERT … SELECT … ON CONFLICT DO UPDATE that checks these counts, and these triggers run inside it, so no other
-- request can read the counts between the check and the raise. Every write sets created_at; the admin's Done sets
-- only closed_at, so it counts nothing.
CREATE TRIGGER loop_marks_counted_insert AFTER INSERT ON loop_marks
BEGIN
  INSERT INTO loop_mark_counts (user_id, day, n) VALUES (NEW.user_id, substr(NEW.created_at, 1, 10), 1)
  ON CONFLICT (user_id, day) DO UPDATE SET n = n + 1;
END;
CREATE TRIGGER loop_marks_counted_update AFTER UPDATE OF created_at ON loop_marks
BEGIN
  INSERT INTO loop_mark_counts (user_id, day, n) VALUES (NEW.user_id, substr(NEW.created_at, 1, 10), 1)
  ON CONFLICT (user_id, day) DO UPDATE SET n = n + 1;
END;
