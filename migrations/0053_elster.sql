-- Sending the VAT return from the ERP over ELSTER (ERiC), see app/server/lib/erp/elster.ts.
--
-- One row (id = 1) with what a transmission needs besides the company settings:
-- tax_office: the 4-digit number of the tax office (Bundesfinanzamtsnummer); with the tax number
--   from company_settings ERiC builds the 13-digit ELSTER tax number.
-- manufacturer_id: the 5-digit Hersteller-ID the tax administration assigned to this software.
-- economic_id: the Wirtschafts-Identifikationsnummer "DE" + 9 digits, if assigned.
-- certificate: the ELSTER certificate file (.pfx), base64, encrypted with the app key. Its PIN
--   is never stored; it is typed in for each transmission.
-- privacy_*: the owner confirmed the privacy information that the ERiC licence (§ 5) requires
--   to show before use; version names the texts that were shown.
CREATE TABLE elster_settings (
    id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
    tax_office CHAR(4) NULL,
    manufacturer_id CHAR(5) NULL,
    economic_id CHAR(11) NULL,
    certificate MEDIUMTEXT NULL,
    certificate_name VARCHAR(190) NULL,
    certificate_uploaded_at DATETIME NULL,
    privacy_version VARCHAR(40) NULL,
    privacy_confirmed_at DATETIME NULL,
    privacy_confirmed_by INT UNSIGNED NULL,
    updated_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every transmission to ELSTER, also tests and failed ones, with the XML as sent and the
-- transmission protocol (PDF) ERiC printed. A successful real one also adds a row to
-- vat_returns (vat_return_id). Rows are never changed or deleted (GoBD).
CREATE TABLE vat_transmissions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    period CHAR(7) NOT NULL,
    test TINYINT(1) NOT NULL,
    ok TINYINT(1) NOT NULL,
    ticket VARCHAR(64) NULL,
    fields_json VARCHAR(1000) NOT NULL,
    xml MEDIUMTEXT NOT NULL,
    protocol LONGBLOB NULL,
    messages TEXT NULL,
    vat_return_id INT UNSIGNED NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL,
    KEY vat_transmissions_period (period, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TRIGGER vat_transmissions_keep_update BEFORE UPDATE ON vat_transmissions FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VAT transmissions cannot be changed.'; END;
CREATE TRIGGER vat_transmissions_keep_delete BEFORE DELETE ON vat_transmissions FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VAT transmissions cannot be deleted.'; END;
