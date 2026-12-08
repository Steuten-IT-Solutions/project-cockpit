-- Payment terms (Zahlungsbedingungen): a payment period in days and optionally a cash
-- discount (Skonto) in basis points (200 = 2 %) for payment within skonto_days of the
-- invoice date. One term can be the default (is_default = 1, kept unique by the code);
-- a customer can have its own (customers.payment_term_id, NULL = the default). A new
-- invoice draft copies the values, so later changes of a term change no invoice.
CREATE TABLE payment_terms (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    days SMALLINT UNSIGNED NOT NULL,
    skonto_bp SMALLINT UNSIGNED NULL,
    skonto_days SMALLINT UNSIGNED NULL,
    is_default TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL,
    archived_at DATETIME NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The payment period from the settings becomes the first, default term.
INSERT INTO payment_terms (name, days, is_default, created_at)
    SELECT CONCAT(payment_days, ' Tage ohne Abzug'), payment_days, 1, UTC_TIMESTAMP() FROM company_settings WHERE id = 1;

ALTER TABLE customers
    ADD COLUMN payment_term_id INT UNSIGNED NULL,
    ADD CONSTRAINT customers_payment_term FOREIGN KEY (payment_term_id) REFERENCES payment_terms (id);

-- The Skonto an invoice offers (both NULL: none), set while it is a draft.
ALTER TABLE invoices
    ADD COLUMN skonto_bp SMALLINT UNSIGNED NULL AFTER payment_days,
    ADD COLUMN skonto_days SMALLINT UNSIGNED NULL AFTER skonto_bp;

-- Skonto the customer deducted with a payment: amount_cents is the money received,
-- skonto_cents the part of the invoice settled by the discount.
ALTER TABLE invoice_payments
    ADD COLUMN skonto_cents BIGINT NOT NULL DEFAULT 0 AFTER amount_cents;

-- The Skonto of a payment split by VAT rate (§ 17 UStG): the taxable amount and the output
-- VAT of the invoice shrink by these amounts in the period of the payment. The split follows
-- the invoice's gross amount per rate; for a small business everything is net (rate 0).
CREATE TABLE invoice_payment_skonto (
    payment_id INT UNSIGNED NOT NULL,
    vat_rate TINYINT UNSIGNED NOT NULL,
    net_cents BIGINT NOT NULL,
    tax_cents BIGINT NOT NULL,
    PRIMARY KEY (payment_id, vat_rate),
    CONSTRAINT invoice_payment_skonto_payment FOREIGN KEY (payment_id) REFERENCES invoice_payments (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
