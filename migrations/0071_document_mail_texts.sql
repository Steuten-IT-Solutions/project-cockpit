-- The layout of the invoice e-mails (0070) for quotes, order confirmations, cancellations and
-- corrections. Only where a kind has no text of its own yet, or still the old standard wording.
-- Reminders have no stored text; theirs is in app/shared/lib/erp.ts (reminderText).

UPDATE company_settings SET mail_text_quote = '{anrede}

vielen Dank für Ihr Interesse. Im Anhang finden Sie {unser_dokument} {nummer} als PDF. Hier die wichtigsten Angaben auf einen Blick:

{uebersicht}

Das Angebot sagt Ihnen zu? Dann genügt eine kurze Antwort auf diese E-Mail. Auch bei Fragen oder Änderungswünschen melden Sie sich gerne.

{agb}

Mit freundlichen Grüßen

{signatur}'
WHERE mail_text_quote IS NULL OR mail_text_quote LIKE '%anbei erhalten Sie%';

UPDATE company_settings SET mail_text_quote_en = '{anrede}

Thank you for your interest. Please find {unser_dokument} {nummer} attached as a PDF. Here are the key details at a glance:

{uebersicht}

Would you like to accept the quotation? A short reply to this e-mail is enough. Please also get in touch if you have any questions or would like changes.

{agb}

Kind regards

{signatur}'
WHERE mail_text_quote_en IS NULL OR mail_text_quote_en LIKE '%Please find attached%';

UPDATE company_settings SET mail_text_order = '{anrede}

vielen Dank für Ihren Auftrag. Im Anhang finden Sie {unser_dokument} {nummer} als PDF. Hier die wichtigsten Angaben auf einen Blick:

{uebersicht}

{zahlung}

{agb}

Haben Sie Fragen zum Auftrag? Dann antworten Sie einfach auf diese E-Mail.

Mit freundlichen Grüßen

{signatur}'
WHERE mail_text_order IS NULL OR mail_text_order LIKE '%anbei erhalten Sie%';

UPDATE company_settings SET mail_text_order_en = '{anrede}

Thank you for your order. Please find {unser_dokument} {nummer} attached as a PDF. Here are the key details at a glance:

{uebersicht}

{zahlung}

{agb}

Do you have any questions about the order? Simply reply to this e-mail.

Kind regards

{signatur}'
WHERE mail_text_order_en IS NULL OR mail_text_order_en LIKE '%Please find attached%';

UPDATE company_settings SET mail_text_cancellation = '{anrede}

im Anhang finden Sie {unser_dokument} {nummer} als PDF. {zahlung}

{uebersicht}

Haben Sie Fragen dazu? Dann antworten Sie einfach auf diese E-Mail.

Mit freundlichen Grüßen

{signatur}'
WHERE mail_text_cancellation IS NULL OR mail_text_cancellation LIKE '%anbei erhalten Sie%';

UPDATE company_settings SET mail_text_cancellation_en = '{anrede}

Please find {unser_dokument} {nummer} attached as a PDF. {zahlung}

{uebersicht}

Do you have any questions about it? Simply reply to this e-mail.

Kind regards

{signatur}'
WHERE mail_text_cancellation_en IS NULL OR mail_text_cancellation_en LIKE '%Please find attached%';
