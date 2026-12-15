-- VAT return (Umsatzsteuer-Voranmeldung), see app/shared/lib/vat.ts.
--
-- incoming_invoices.vat_case: how the invoice counts for the return, set by hand on the page
-- "Umsatzsteuer": none, eu (§ 13b Abs. 1, Kz 46/47) or foreign (§ 13b Abs. 2, Kz 84/85).
-- NULL means the ERP's suggestion counts (from the supplier's country and the VAT on the invoice).
ALTER TABLE incoming_invoices
    ADD COLUMN vat_case VARCHAR(10) NULL AFTER category;

-- The official monthly exchange rates of the Federal Ministry of Finance (§ 16 Abs. 6 UStG),
-- units of the currency per 1 euro, as the BMF lists them. period is the month, 'YYYY-MM'.
-- source: ecb (fetched: the BMF rates are the monthly averages of the ECB reference rates,
-- rounded as the BMF prints them) or manual (typed in, e.g. to correct a fetched one).
CREATE TABLE vat_exchange_rates (
    currency CHAR(3) NOT NULL,
    period CHAR(7) NOT NULL,
    rate DECIMAL(12, 6) NOT NULL,
    source VARCHAR(10) NOT NULL,
    updated_at DATETIME NOT NULL,
    PRIMARY KEY (currency, period)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Returns that were filed, with the values as filed (JSON of the Kennzahlen), so that a later
-- change of an invoice shows that a corrected return (Kz 10) is needed. A correction is a new
-- row for the same period; rows are never changed or deleted.
-- method: manual (typed into Mein ELSTER) or elster (sent from the ERP).
-- ticket: the transfer ticket ELSTER answers with, when sent from the ERP.
CREATE TABLE vat_returns (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    period CHAR(7) NOT NULL,
    fields_json VARCHAR(1000) NOT NULL,
    corrected TINYINT(1) NOT NULL,
    method VARCHAR(10) NOT NULL,
    filed_on DATE NOT NULL,
    ticket VARCHAR(64) NULL,
    note VARCHAR(255) NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL,
    KEY vat_returns_period (period, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TRIGGER vat_returns_keep_update BEFORE UPDATE ON vat_returns FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Filed VAT returns cannot be changed.'; END;
CREATE TRIGGER vat_returns_keep_delete BEFORE DELETE ON vat_returns FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Filed VAT returns cannot be deleted.'; END;
