-- The annual profit statement (Einnahmenüberschussrechnung, page "Jahresabschluss").
-- euer_line: the line of the Anlage EÜR an incoming invoice belongs to, as a key of
-- app/shared/lib/euer.ts; NULL means the one its category suggests. A key and not the line number,
-- because the numbers on the official form move from year to year.
ALTER TABLE incoming_invoices
    ADD COLUMN euer_line VARCHAR(20) NULL AFTER category;

-- What the ERP cannot know from invoices, typed in by hand per year: money moved between the
-- business and the private account, the home office allowance, a bank fee without an invoice.
-- amount_cents may be negative to correct a line.
CREATE TABLE euer_entries (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    year SMALLINT UNSIGNED NOT NULL,
    euer_line VARCHAR(20) NOT NULL,
    label VARCHAR(150) NOT NULL,
    amount_cents BIGINT NOT NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL,
    KEY euer_entries_year (year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
