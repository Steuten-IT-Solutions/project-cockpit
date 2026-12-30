-- The yearly tax returns over ELSTER (page "Jahresabschluss"), see app/server/lib/erp/annual.ts.
--
-- business_type: "Art des Betriebs", required on both forms, e.g. "IT-Dienstleistungen".
-- business_started_on: first day of the business; in its first year the VAT return names the
--   part of the year in which it existed.
ALTER TABLE elster_settings
    ADD COLUMN business_type VARCHAR(100) NULL AFTER economic_id,
    ADD COLUMN business_started_on DATE NULL AFTER business_type;

-- Every transmission of a yearly return, also tests and failed ones, like vat_transmissions for
-- the months. kind: 'vat' (Umsatzsteuererklärung, USt 2 A) or 'euer' (Anlage EÜR). A successful
-- real one means: filed; the next real one is then a corrected return. Never changed or deleted (GoBD).
CREATE TABLE annual_transmissions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    kind VARCHAR(10) NOT NULL,
    year SMALLINT UNSIGNED NOT NULL,
    test TINYINT(1) NOT NULL,
    ok TINYINT(1) NOT NULL,
    ticket VARCHAR(64) NULL,
    fields_json TEXT NOT NULL,
    xml MEDIUMTEXT NOT NULL,
    protocol LONGBLOB NULL,
    messages TEXT NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL,
    KEY annual_transmissions_year (year, kind, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TRIGGER annual_transmissions_keep_update BEFORE UPDATE ON annual_transmissions FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Annual transmissions cannot be changed.'; END;
CREATE TRIGGER annual_transmissions_keep_delete BEFORE DELETE ON annual_transmissions FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Annual transmissions cannot be deleted.'; END;
