-- New e-mail text for invoices with layout: {uebersicht} (box with amount and bank details),
-- {zahlung} (how to pay) and {signatur} (see app/server/lib/erp/documentMail.ts).

-- Texts stored before {anrede} existed greet everybody with the general line. {anrede} writes
-- the same line when no person is known, and the name when there is one.
UPDATE company_settings SET
    mail_text = REPLACE(mail_text, 'Sehr geehrte Damen und Herren,', '{anrede}'),
    mail_text_invoice = REPLACE(mail_text_invoice, 'Sehr geehrte Damen und Herren,', '{anrede}'),
    mail_text_cancellation = REPLACE(mail_text_cancellation, 'Sehr geehrte Damen und Herren,', '{anrede}'),
    mail_text_quote = REPLACE(mail_text_quote, 'Sehr geehrte Damen und Herren,', '{anrede}'),
    mail_text_order = REPLACE(mail_text_order, 'Sehr geehrte Damen und Herren,', '{anrede}'),
    mail_text_en = REPLACE(mail_text_en, 'Dear Sir or Madam,', '{anrede}'),
    mail_text_invoice_en = REPLACE(mail_text_invoice_en, 'Dear Sir or Madam,', '{anrede}'),
    mail_text_cancellation_en = REPLACE(mail_text_cancellation_en, 'Dear Sir or Madam,', '{anrede}'),
    mail_text_quote_en = REPLACE(mail_text_quote_en, 'Dear Sir or Madam,', '{anrede}'),
    mail_text_order_en = REPLACE(mail_text_order_en, 'Dear Sir or Madam,', '{anrede}');

-- Only where invoices have no text of their own yet, or still the old standard wording.
UPDATE company_settings SET mail_text_invoice = '{anrede}

vielen Dank für Ihr Vertrauen. Im Anhang finden Sie {unser_dokument} {nummer} als PDF. Hier die wichtigsten Angaben auf einen Blick:

{uebersicht}

{zahlung}

Haben Sie Fragen zur Rechnung? Dann antworten Sie einfach auf diese E-Mail.

Mit freundlichen Grüßen

{signatur}'
WHERE mail_text_invoice IS NULL OR mail_text_invoice LIKE '%anbei erhalten Sie%';

UPDATE company_settings SET mail_text_invoice_en = '{anrede}

Thank you for your business. Please find {unser_dokument} {nummer} attached as a PDF. Here are the key details at a glance:

{uebersicht}

{zahlung}

Do you have any questions about the invoice? Simply reply to this e-mail.

Kind regards

{signatur}'
WHERE mail_text_invoice_en IS NULL OR mail_text_invoice_en LIKE '%Please find attached%';
