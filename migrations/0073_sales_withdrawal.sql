-- The withdrawal notice (Widerrufsbelehrung) as sent with a quote or order to a private customer,
-- stored on issuing so that it stays provable which version the customer got.
CREATE TABLE sales_withdrawal (
    document_id INT UNSIGNED NOT NULL PRIMARY KEY,
    content LONGBLOB NOT NULL,
    sha256 CHAR(64) NOT NULL,
    created_at DATETIME NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TRIGGER sales_withdrawal_keep_update BEFORE UPDATE ON sales_withdrawal FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Issued documents cannot be changed.'; END;
CREATE TRIGGER sales_withdrawal_keep_delete BEFORE DELETE ON sales_withdrawal FOR EACH ROW BEGIN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Issued documents cannot be deleted.'; END;
