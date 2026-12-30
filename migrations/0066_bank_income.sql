-- A credit on the business account can be assigned to the outgoing invoice it paid: the booking
-- points to the payment (invoice_payments), which names the invoice. payment_by_hand = 1: the
-- payment had been entered by hand before the statement was read; undoing the assignment then
-- keeps it. Otherwise the payment came from the booking and is removed with the assignment.
ALTER TABLE bank_transactions
    ADD COLUMN invoice_payment_id INT UNSIGNED NULL AFTER incoming_invoice_id,
    ADD COLUMN payment_by_hand TINYINT(1) NOT NULL DEFAULT 0 AFTER invoice_payment_id,
    ADD UNIQUE KEY bank_transactions_payment (invoice_payment_id);
