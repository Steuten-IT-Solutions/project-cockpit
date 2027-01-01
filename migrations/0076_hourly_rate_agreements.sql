-- Agreements on an hourly rate (kind "rate" in signatures) and confirming by link instead of
-- signing on site. The link's token is stored only as SHA-256. channel says how it was agreed:
-- "onsite" (drawn signature) or "link" (confirmed on the page behind the link; no place then).
ALTER TABLE signatures
    ADD COLUMN channel VARCHAR(10) NOT NULL DEFAULT 'onsite',
    ADD COLUMN link_token_hash CHAR(64) NULL,
    ADD COLUMN link_sent_to VARCHAR(190) NULL,
    ADD COLUMN link_sent_at DATETIME NULL,
    ADD COLUMN link_expires_at DATETIME NULL,
    ADD UNIQUE KEY signatures_link (link_token_hash);

-- Withdrawals sent with the online function (§ 356a BGB), which consumers must have for contracts
-- concluded on a web page. signature_id is set when the function was opened from the contract's own
-- link; otherwise the consumer only named the contract. confirmed_at: when the acknowledgement of
-- receipt went out by e-mail.
CREATE TABLE contract_withdrawals (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    signature_id INT UNSIGNED NULL,
    name VARCHAR(150) NOT NULL,
    contract VARCHAR(500) NOT NULL,
    email VARCHAR(190) NOT NULL,
    received_at DATETIME NOT NULL,
    confirmed_at DATETIME NULL,
    KEY contract_withdrawals_signature (signature_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
