-- Calendar sync per user (app/server/lib/calendar): every user sets up their own calendars on
-- "Mein Kalender", and the blockers go into the calendar of the user's own e-mail address
-- (users.email, set in the user administration). Replaces the one company-wide setting of 0037.

-- Per user: sync on or off, and the last problem with the user's Microsoft 365 calendar.
CREATE TABLE calendar_users (
    user_id INT UNSIGNED NOT NULL PRIMARY KEY,
    enabled TINYINT(1) NOT NULL DEFAULT 0,
    last_error VARCHAR(500) NULL,
    updated_at DATETIME NOT NULL,
    CONSTRAINT calendar_users_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Calendars set up before belong to the user whose address got the blockers, else to the
-- first super user (the only one who could open the settings).
ALTER TABLE calendar_sources ADD COLUMN user_id INT UNSIGNED NULL AFTER id;
UPDATE calendar_sources SET user_id = COALESCE(
    (SELECT u.id FROM users u JOIN calendar_settings s ON s.id = 1 AND u.email = s.mailbox ORDER BY u.id LIMIT 1),
    (SELECT u.id FROM users u WHERE FIND_IN_SET('super', u.roles) > 0 ORDER BY u.id LIMIT 1));
INSERT INTO calendar_users (user_id, enabled, updated_at)
    SELECT DISTINCT c.user_id, s.enabled, s.updated_at FROM calendar_sources c JOIN calendar_settings s ON s.id = 1 WHERE c.user_id IS NOT NULL;
DELETE FROM calendar_sources WHERE user_id IS NULL;
ALTER TABLE calendar_sources MODIFY user_id INT UNSIGNED NOT NULL,
    ADD KEY calendar_sources_user (user_id),
    ADD CONSTRAINT calendar_sources_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

DROP TABLE calendar_settings;
