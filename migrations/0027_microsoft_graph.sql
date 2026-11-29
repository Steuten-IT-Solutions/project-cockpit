-- Microsoft Graph (Microsoft 365): fetching the mailbox for incoming invoices and sending
-- e-mails through an Entra app that signs in with a certificate. Each part is switched on
-- separately; until then IMAP and the server's sendmail stay in use.
CREATE TABLE graph_settings (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    tenant_id VARCHAR(64) NULL,
    client_id VARCHAR(64) NULL,
    -- Object id of the app registration (not of the enterprise application), for addKey/removeKey.
    app_object_id VARCHAR(64) NULL,
    -- The mailbox fetched for incoming invoices, e.g. eingangsrechnung@….
    mailbox VARCHAR(190) NULL,
    fetch_enabled TINYINT(1) NOT NULL DEFAULT 0,
    send_enabled TINYINT(1) NOT NULL DEFAULT 0,
    updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The app's certificates. The private key is encrypted with the app key. status:
-- pending (made, not yet confirmed by a sign-in), active (in use), retiring (replaced,
-- removed at Microsoft after the new one worked), retired.
CREATE TABLE graph_certificates (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    thumbprint CHAR(40) NOT NULL,
    certificate TEXT NOT NULL,
    private_key TEXT NOT NULL,
    -- keyCredential id at Microsoft; NULL for a certificate uploaded by hand in the portal.
    key_id CHAR(36) NULL,
    not_before DATETIME NOT NULL,
    not_after DATETIME NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'pending',
    last_used_at DATETIME NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    KEY graph_certificates_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
