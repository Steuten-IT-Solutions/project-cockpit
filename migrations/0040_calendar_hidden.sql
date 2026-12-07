-- Blockers the user removed by hand on "Mein Kalender" (e.g. a meeting at work they do not
-- attend). The sync does not make them again. ignore_key is the appointment's key
-- (calendar_blockers.uid_key) or, for a whole series, its series key; end_at lets a hidden
-- single appointment be forgotten once it is over (NULL for a series: kept until shown again).
ALTER TABLE calendar_blockers ADD COLUMN series_key CHAR(64) NULL AFTER uid_key;

CREATE TABLE calendar_hidden (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    source_id INT UNSIGNED NOT NULL,
    ignore_key CHAR(64) NOT NULL,
    whole_series TINYINT(1) NOT NULL DEFAULT 0,
    end_at DATETIME NULL,
    created_at DATETIME NOT NULL,
    UNIQUE KEY calendar_hidden_key (source_id, ignore_key),
    CONSTRAINT calendar_hidden_source FOREIGN KEY (source_id) REFERENCES calendar_sources (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
