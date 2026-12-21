-- Payments of the VAT of a return (Umsatzsteuer-Voranmeldung) to the tax office, recorded by
-- hand on the page "Umsatzsteuer" (see app/shared/lib/vat.ts). Several rows per month are
-- possible (part payments, a later payment after a corrected return).
-- paid_from: business or private (paid from the private account counts as a contribution).
-- A row typed in by mistake can be deleted; the page asks before it does.
CREATE TABLE vat_payments (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    period CHAR(7) NOT NULL,
    paid_on DATE NOT NULL,
    amount_cents INT NOT NULL,
    paid_from VARCHAR(10) NOT NULL,
    note VARCHAR(255) NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL,
    KEY vat_payments_period (period, paid_on)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
