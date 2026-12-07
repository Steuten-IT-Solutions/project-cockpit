-- Calendar blockers carry the title and description of the appointment they stand for.
-- content_hash is the fingerprint of the text a blocker was written with, so a changed title,
-- description or calendar name updates the blocker. Existing blockers have none and get their
-- text with the next sync.
ALTER TABLE calendar_blockers ADD COLUMN content_hash CHAR(64) NULL AFTER end_at;
