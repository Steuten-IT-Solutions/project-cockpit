-- Signatures a customer draws on the phone or tablet on site: under an issued quote or order
-- (document_id set), under an order without a quote (kind "job": subject and price), or only under
-- the terms for future orders (kind "terms").
-- A row is prepared first, with the exact terms and withdrawal notice the customer gets to read,
-- and can be deleted until it is signed. Signing stores one PDF with everything that was signed;
-- from then on the row never changes.
CREATE TABLE signatures (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    customer_id INT UNSIGNED NOT NULL,
    document_id INT UNSIGNED NULL,
    kind VARCHAR(10) NOT NULL,
    subject VARCHAR(2000) NULL,
    price VARCHAR(500) NULL,
    consumer TINYINT(1) NOT NULL,
    terms_date DATE NULL,
    terms LONGBLOB NULL,
    withdrawal LONGBLOB NULL,
    created_by INT UNSIGNED NULL,
    created_at DATETIME NOT NULL,
    signed_at DATETIME NULL,
    signer_name VARCHAR(150) NULL,
    place VARCHAR(100) NULL,
    delivery VARCHAR(10) NULL,
    terms_future TINYINT(1) NOT NULL DEFAULT 0,
    early_start TINYINT(1) NOT NULL DEFAULT 0,
    content LONGBLOB NULL,
    sha256 CHAR(64) NULL,
    KEY signatures_customer (customer_id),
    KEY signatures_document (document_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TRIGGER signatures_keep_update BEFORE UPDATE ON signatures FOR EACH ROW BEGIN IF OLD.signed_at IS NOT NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A signed document cannot be changed.'; END IF; END;
CREATE TRIGGER signatures_keep_delete BEFORE DELETE ON signatures FOR EACH ROW BEGIN IF OLD.signed_at IS NOT NULL THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A signed document cannot be deleted.'; END IF; END;

-- When the papers went to the customer by e-mail: before signing ("papers", needed when a consumer
-- agrees to get them by e-mail instead of on paper) and the signed copy afterwards ("copy").
CREATE TABLE signature_mails (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    signature_id INT UNSIGNED NOT NULL,
    purpose VARCHAR(10) NOT NULL,
    recipient VARCHAR(190) NOT NULL,
    sent_at DATETIME NOT NULL,
    KEY signature_mails_signature (signature_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
