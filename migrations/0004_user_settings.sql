-- Each user's settings (#224, ADR 0015): JSON with only what they changed, checked in core
-- (`src/core/settings.ts`); null: every setting at its default.
ALTER TABLE users ADD COLUMN settings TEXT;
