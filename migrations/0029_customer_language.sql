-- The language of a customer's documents and e-mails: de (German, the default) or en
-- (English). Invoices and quotes/orders keep the language they were issued in, so a later
-- change at the customer does not change the language of mails about older documents.
-- Existing rows were all issued in German.
ALTER TABLE customers
    ADD COLUMN language CHAR(2) NOT NULL DEFAULT 'de' AFTER country;

ALTER TABLE invoices
    ADD COLUMN language CHAR(2) NOT NULL DEFAULT 'de' AFTER type;

ALTER TABLE sales_documents
    ADD COLUMN language CHAR(2) NOT NULL DEFAULT 'de' AFTER kind;

-- English e-mail texts next to the German ones (NULL: the English default text), and the
-- English exemption reason for positions with 0 % when not a small business.
ALTER TABLE company_settings
    ADD COLUMN mail_text_en TEXT NULL AFTER mail_text_order,
    ADD COLUMN mail_text_invoice_en TEXT NULL AFTER mail_text_en,
    ADD COLUMN mail_text_cancellation_en TEXT NULL AFTER mail_text_invoice_en,
    ADD COLUMN mail_text_quote_en TEXT NULL AFTER mail_text_cancellation_en,
    ADD COLUMN mail_text_order_en TEXT NULL AFTER mail_text_quote_en,
    ADD COLUMN exemption_reason_en VARCHAR(255) NULL AFTER exemption_reason;
