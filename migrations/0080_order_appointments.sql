-- An order for appointments (kind "job" in signatures) can belong to several of them: every
-- appointment linked to the order. signatures.appointment_* stays the one appointment the order
-- names, as the customer reads it. event_key is the SHA-256 of event_id as in
-- calendar_event_customers; series_key the one of the series, so that deleting a series finds its
-- appointments. event_id is NULL for old orders whose appointment id is not known anymore.
CREATE TABLE signature_appointments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    signature_id INT UNSIGNED NOT NULL,
    user_id INT UNSIGNED NULL,
    event_key CHAR(64) NOT NULL,
    event_id VARCHAR(512) NULL,
    series_key CHAR(64) NULL,
    start_at DATETIME NOT NULL,
    all_day TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    UNIQUE KEY signature_appointments_event (signature_id, event_key),
    KEY signature_appointments_key (event_key),
    KEY signature_appointments_series (series_key),
    CONSTRAINT signature_appointments_signature FOREIGN KEY (signature_id) REFERENCES signatures (id) ON DELETE CASCADE,
    CONSTRAINT signature_appointments_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO signature_appointments (signature_id, user_id, event_key, event_id, start_at, all_day, created_at)
SELECT s.id, u.id, s.appointment_key, l.event_id, s.appointment_start, s.appointment_all_day, s.created_at
FROM signatures s
LEFT JOIN users u ON u.id = s.created_by
LEFT JOIN calendar_event_customers l ON l.user_id = s.created_by AND l.event_key = s.appointment_key
WHERE s.appointment_key IS NOT NULL AND s.appointment_start IS NOT NULL;
