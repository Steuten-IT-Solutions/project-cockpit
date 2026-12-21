-- The transfer confirmation of a VAT payment (PDF or photo from the banking app), kept as received
-- with the payment on the page "Umsatzsteuer". Optional: payments can still be noted without one.
ALTER TABLE vat_payments
    ADD COLUMN receipt_name VARCHAR(190) NULL AFTER note,
    ADD COLUMN receipt_type VARCHAR(40) NULL AFTER receipt_name,
    ADD COLUMN receipt LONGBLOB NULL AFTER receipt_type;
