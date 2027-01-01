-- Cancellations and corrections (type 381) that were finalized but never sent to the customer can be
-- taken back. The document, its number and its place in the hash chain stay as they are; a row here only
-- says that it does not count. Never changed or deleted, like the documents themselves.
CREATE TABLE invoice_retractions (
    invoice_id INT UNSIGNED NOT NULL PRIMARY KEY,
    reason VARCHAR(300) NULL,
    created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TRIGGER invoice_retractions_keep_update BEFORE UPDATE ON invoice_retractions FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A retraction cannot be changed.'; END;
CREATE TRIGGER invoice_retractions_keep_delete BEFORE DELETE ON invoice_retractions FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A retraction cannot be deleted.'; END;
