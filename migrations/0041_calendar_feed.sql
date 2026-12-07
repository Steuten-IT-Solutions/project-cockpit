-- "Mein Kalender" → a secret calendar address per user (ICS feed of the own Microsoft 365
-- calendar without the sync's blockers), e.g. to subscribe to it in a private Google calendar.
-- The token is looked up by its SHA-256 hash and kept encrypted (app key) so the page can show
-- the address again; NULL = no address.
ALTER TABLE calendar_users
    ADD COLUMN feed_token_hash CHAR(64) NULL AFTER enabled,
    ADD COLUMN feed_token_enc VARCHAR(255) NULL AFTER feed_token_hash,
    ADD UNIQUE KEY calendar_users_feed (feed_token_hash);
