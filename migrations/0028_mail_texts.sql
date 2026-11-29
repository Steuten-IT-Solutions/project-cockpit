-- The default e-mail text said "unsere {dokument}", which reads "unsere Angebot" for a quote.
-- The new placeholder {unser_dokument} gives "unsere Rechnung" / "unser Angebot". Stored texts
-- that still contain the old phrase get the new placeholder; other wording stays untouched.
UPDATE company_settings
    SET mail_text = REPLACE(mail_text, 'unsere {dokument}', '{unser_dokument}')
    WHERE mail_text LIKE '%unsere {dokument}%';

-- Own e-mail text per kind of document; NULL uses the general text (mail_text).
-- Reminders keep their generated text, which already names the overdue invoice.
ALTER TABLE company_settings
    ADD COLUMN mail_text_invoice TEXT NULL AFTER mail_text,
    ADD COLUMN mail_text_cancellation TEXT NULL AFTER mail_text_invoice,
    ADD COLUMN mail_text_quote TEXT NULL AFTER mail_text_cancellation,
    ADD COLUMN mail_text_order TEXT NULL AFTER mail_text_quote;
