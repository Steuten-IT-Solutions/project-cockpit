-- Update keys of the company apps (Kompanie-Apps): one key per company, sent by the app when it
-- asks for new versions. All companies will get the same package from the template repository;
-- the cockpit hands it out only for a valid key (app/server/lib/updates, README "Update keys").
--
-- kompanie: the company's identity "organisation/name" as in status and bug reports. For companies
--   that had a repository of their own it is that repository; new companies need none. Never changed.
-- subscription_id: the maintenance contract in the ERP that decides until when new versions are due.
-- offer: what the company booked (app, website, both); NULL: no restriction.
-- key_hash: SHA-256 of the key, to find it. key_enc: the key itself, encrypted with the app key, so
--   it can be shown again (e.g. for the company's test installation).
-- blocked_at: blocked by hand; no packages at all.
CREATE TABLE update_keys (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    kompanie VARCHAR(140) NOT NULL,
    name VARCHAR(100) NOT NULL,
    subscription_id INT UNSIGNED NULL,
    offer VARCHAR(10) NULL,
    key_hash CHAR(64) NOT NULL,
    key_enc VARCHAR(255) NOT NULL,
    note VARCHAR(500) NULL,
    blocked_at DATETIME NULL,
    created_at DATETIME NOT NULL,
    replaced_at DATETIME NULL,
    UNIQUE KEY update_keys_kompanie (kompanie),
    UNIQUE KEY update_keys_subscription (subscription_id),
    UNIQUE KEY update_keys_hash (key_hash),
    CONSTRAINT update_keys_subscription_fk FOREIGN KEY (subscription_id) REFERENCES subscriptions (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The installations that use a key: one real and one test installation each.
CREATE TABLE update_key_installations (
    key_id INT UNSIGNED NOT NULL,
    installation_id CHAR(32) NOT NULL,
    test_system TINYINT(1) NOT NULL DEFAULT 0,
    version VARCHAR(30) NULL,
    first_seen DATETIME NOT NULL,
    last_seen DATETIME NOT NULL,
    PRIMARY KEY (key_id, installation_id),
    CONSTRAINT update_key_installations_fk FOREIGN KEY (key_id) REFERENCES update_keys (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The signed update list of the common package, exactly as the template repository signed it (one
-- row, id 1). The packages themselves are files on the server, not rows (server/lib/updates/packages.ts).
CREATE TABLE update_list (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    serial BIGINT UNSIGNED NOT NULL,
    envelope MEDIUMTEXT NOT NULL,
    received_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
