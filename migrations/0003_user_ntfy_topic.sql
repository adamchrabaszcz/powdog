-- Each user's own private ntfy topic for their alerts (#83, ADR 0007); null: no alerts. The owner's
-- missed-run alert keeps its own Worker secret (NTFY_TOPIC, #77).
ALTER TABLE users ADD COLUMN ntfy_topic TEXT;
