-- Calendar sync (app/server/lib/calendar): the cockpit reads other calendars (private Google
-- calendar, the employer's Outlook calendar) through their secret iCal addresses and puts a
-- "busy" blocker for each of their appointments into one Microsoft 365 calendar, so Microsoft
-- Bookings and colleagues see those times as taken. Only times are copied, never titles.

-- One row: which Microsoft 365 mailbox gets the blockers, and whether the sync runs at all.
CREATE TABLE calendar_settings (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    mailbox VARCHAR(190) NULL,
    enabled TINYINT(1) NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- A calendar that is read. The iCal address is a secret (anyone with it can read the
-- calendar), so it is stored encrypted with the app key.
CREATE TABLE calendar_sources (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(60) NOT NULL,
    url TEXT NOT NULL,
    enabled TINYINT(1) NOT NULL DEFAULT 1,
    last_sync_at DATETIME NULL,
    last_error VARCHAR(500) NULL,
    -- Appointments found in the last successful read (within the synced period).
    last_count INT UNSIGNED NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One blocker the cockpit created in Microsoft 365, so it can move or remove it later.
-- uid_key is a SHA-256 of the appointment's UID and, for a repeating one, the occurrence.
-- No foreign key on source_id: blockers of a deleted source are removed at Microsoft first.
CREATE TABLE calendar_blockers (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    source_id INT UNSIGNED NOT NULL,
    uid_key CHAR(64) NOT NULL,
    mailbox VARCHAR(190) NOT NULL,
    event_id VARCHAR(512) NOT NULL,
    start_at DATETIME NOT NULL,
    end_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL,
    UNIQUE KEY calendar_blockers_key (source_id, uid_key),
    KEY calendar_blockers_end (end_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
