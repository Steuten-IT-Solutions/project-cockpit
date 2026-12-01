-- Service period per invoice line (e.g. the maintenance year of a recurring invoice). It is
-- printed below the line's name and written to the e-invoice per position (EN 16931 BG-26).
-- When every line has one, the document leaves out the single "Leistungsdatum".
ALTER TABLE invoice_lines
  ADD COLUMN period_from DATE NULL AFTER discount_bp,
  ADD COLUMN period_to DATE NULL AFTER period_from;

-- Drafts of recurring invoices created before had the period as the first line of their
-- note ("Leistungszeitraum 01.12.2026 – 30.11.2027"): move it onto their lines. Finalized
-- invoices stay as issued (the triggers of 0013 refuse any change to them anyway).
UPDATE invoice_lines l JOIN invoices i ON i.id = l.invoice_id
  SET l.period_from = STR_TO_DATE(SUBSTRING(i.note, 19, 10), '%d.%m.%Y'),
      l.period_to = STR_TO_DATE(SUBSTRING(i.note, 32, 10), '%d.%m.%Y')
  WHERE i.status = 'draft' AND i.source_type = 'subscription'
    AND i.note LIKE 'Leistungszeitraum __.__.____ – __.__.____%'
    AND STR_TO_DATE(SUBSTRING(i.note, 19, 10), '%d.%m.%Y') IS NOT NULL
    AND STR_TO_DATE(SUBSTRING(i.note, 32, 10), '%d.%m.%Y') IS NOT NULL;

UPDATE invoices
  SET note = NULLIF(TRIM(TRIM(BOTH CHAR(10) FROM SUBSTRING(note, 42))), '')
  WHERE status = 'draft' AND source_type = 'subscription'
    AND note LIKE 'Leistungszeitraum __.__.____ – __.__.____%'
    AND STR_TO_DATE(SUBSTRING(note, 19, 10), '%d.%m.%Y') IS NOT NULL
    AND STR_TO_DATE(SUBSTRING(note, 32, 10), '%d.%m.%Y') IS NOT NULL;
