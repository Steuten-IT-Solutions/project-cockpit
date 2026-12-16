-- Confirmations of foreign EU VAT ids (USt-IdNr.) by the Federal Central Tax Office (BZSt,
-- eVatR, § 18e UStG), see app/server/lib/erp/vatIdCheck.ts. Each query is kept as the proof
-- that the customer's VAT id was checked, so rows are never changed or deleted.
--
-- vat_id / requester_vat_id: the customer's id that was asked for and the own German id.
-- name, street, postcode, city: what was sent for the qualified confirmation.
-- outcome: valid, invalid (not issued, not valid at that time, wrong format) or failed
-- (the service could not answer). status: the BZSt's code, e.g. evatr-0000.
-- result_*: the qualified answer per field: A matches, B differs, C not asked, D not given
-- by the member state.
-- query_id / queried_at: the BZSt's id of the query and its time (UTC).
-- invoice_id: the invoice whose finalizing ran the check (no foreign key: a draft whose
-- finalizing was refused may be deleted later, the proof stays).
CREATE TABLE vat_id_checks (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    customer_id INT UNSIGNED NOT NULL,
    invoice_id INT UNSIGNED NULL,
    vat_id VARCHAR(20) NOT NULL,
    requester_vat_id VARCHAR(20) NOT NULL,
    name VARCHAR(100) NULL,
    street VARCHAR(100) NULL,
    postcode VARCHAR(10) NULL,
    city VARCHAR(100) NULL,
    outcome VARCHAR(10) NOT NULL,
    status VARCHAR(12) NULL,
    message VARCHAR(255) NOT NULL,
    result_name CHAR(1) NULL,
    result_street CHAR(1) NULL,
    result_postcode CHAR(1) NULL,
    result_city CHAR(1) NULL,
    valid_from DATE NULL,
    valid_until DATE NULL,
    query_id VARCHAR(40) NULL,
    queried_at DATETIME NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL,
    KEY vat_id_checks_customer (customer_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TRIGGER vat_id_checks_keep_update BEFORE UPDATE ON vat_id_checks FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VAT id checks cannot be changed.'; END;
CREATE TRIGGER vat_id_checks_keep_delete BEFORE DELETE ON vat_id_checks FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'VAT id checks cannot be deleted.'; END;
