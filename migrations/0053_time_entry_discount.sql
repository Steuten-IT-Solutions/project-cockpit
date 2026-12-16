-- Discount on a time entry in hundredths of a percent (1000 = 10 %), carried to the invoice
-- position like a discount typed there (invoice_lines.discount_bp). 0 = none.
ALTER TABLE time_entries
    ADD COLUMN discount_bp SMALLINT UNSIGNED NOT NULL DEFAULT 0 AFTER unit_price_cents;
