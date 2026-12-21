-- Bank statements (Kontoauszüge) as CAMT files (camt.053 day statements, camt.052 reports),
-- to see which debits paid which incoming invoices (see app/README.md, "ERP").
-- A business account: the uploaded file is kept unchanged like a received invoice (GoBD) and
-- every booking is stored. A private account (account_kind 'private'): neither the file nor
-- private bookings are stored, only the bookings the user assigned to an incoming invoice.
-- Bookings can be assigned or set aside with a reason, but their bank data never changes; a
-- private booking whose assignment is undone is deleted again, as it was never needed.

CREATE TABLE bank_files (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    file_name VARCHAR(190) NOT NULL,
    file_type VARCHAR(100) NOT NULL,
    file_sha256 CHAR(64) NOT NULL,
    -- What the file held: camt.053 or camt.052 (a ZIP may hold several), the accounts and the period.
    format VARCHAR(20) NOT NULL,
    accounts VARCHAR(255) NULL,
    from_date DATE NULL,
    to_date DATE NULL,
    entries INT UNSIGNED NOT NULL,
    created_at DATETIME NOT NULL,
    UNIQUE KEY bank_files_sha (file_sha256)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE bank_file_contents (
    bank_file_id INT UNSIGNED NOT NULL PRIMARY KEY,
    content LONGBLOB NOT NULL,
    created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One booking. bank_file_id is NULL for a booking from a private account. amount_cents is negative for a debit, positive for a credit. entry_key identifies
-- the same booking in a later file (overlapping periods), so it is stored only once.
-- status open, matched (incoming_invoice_id set) or ignored (ignored_reason set).
CREATE TABLE bank_transactions (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    bank_file_id INT UNSIGNED NULL,
    account_kind VARCHAR(10) NOT NULL,
    account_iban VARCHAR(34) NULL,
    booking_date DATE NOT NULL,
    value_date DATE NULL,
    amount_cents BIGINT NOT NULL,
    currency CHAR(3) NOT NULL,
    counterparty_name VARCHAR(140) NULL,
    counterparty_iban VARCHAR(34) NULL,
    creditor_id VARCHAR(35) NULL,
    mandate_id VARCHAR(35) NULL,
    end_to_end_id VARCHAR(35) NULL,
    booking_text VARCHAR(140) NULL,
    purpose VARCHAR(500) NULL,
    entry_key CHAR(64) NOT NULL,
    status VARCHAR(10) NOT NULL,
    incoming_invoice_id INT UNSIGNED NULL,
    ignored_reason VARCHAR(255) NULL,
    created_at DATETIME NOT NULL,
    updated_at DATETIME NOT NULL,
    UNIQUE KEY bank_transactions_entry (entry_key),
    KEY bank_transactions_status (status, booking_date),
    KEY bank_transactions_incoming (incoming_invoice_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TRIGGER bank_files_keep_delete BEFORE DELETE ON bank_files FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Bank files cannot be deleted.'; END;
CREATE TRIGGER bank_file_contents_keep_update BEFORE UPDATE ON bank_file_contents FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Bank files cannot be changed.'; END;
CREATE TRIGGER bank_file_contents_keep_delete BEFORE DELETE ON bank_file_contents FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Bank files cannot be deleted.'; END;
CREATE TRIGGER bank_transactions_keep_delete BEFORE DELETE ON bank_transactions FOR EACH ROW BEGIN IF OLD.account_kind <> 'private' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Bookings of a business account cannot be deleted.'; END IF; END;
CREATE TRIGGER bank_transactions_keep_data BEFORE UPDATE ON bank_transactions FOR EACH ROW BEGIN IF NOT (NEW.bank_file_id <=> OLD.bank_file_id AND NEW.account_kind <=> OLD.account_kind AND NEW.account_iban <=> OLD.account_iban AND NEW.booking_date <=> OLD.booking_date AND NEW.value_date <=> OLD.value_date AND NEW.amount_cents <=> OLD.amount_cents AND NEW.currency <=> OLD.currency AND NEW.counterparty_name <=> OLD.counterparty_name AND NEW.counterparty_iban <=> OLD.counterparty_iban AND NEW.creditor_id <=> OLD.creditor_id AND NEW.mandate_id <=> OLD.mandate_id AND NEW.end_to_end_id <=> OLD.end_to_end_id AND NEW.booking_text <=> OLD.booking_text AND NEW.purpose <=> OLD.purpose AND NEW.entry_key <=> OLD.entry_key) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'The bank data of a booking cannot be changed.'; END IF; END;

-- Who paid an incoming invoice: 'business' (business account) or 'private' (paid from a private
-- account, i.e. a Privateinlage); NULL when not said. Set by an assignment of a bank booking or
-- chosen when marking as paid by hand.
ALTER TABLE incoming_invoices
    ADD COLUMN paid_from VARCHAR(10) NULL AFTER paid_cents;
