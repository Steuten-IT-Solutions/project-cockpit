-- What an incoming invoice was for ("Was wurde gekauft"), next to the free note: suggested from the
-- document (app/server/lib/erp/describe.ts) and shown wherever an expense is listed. NULL = not said yet.
ALTER TABLE incoming_invoices ADD COLUMN description VARCHAR(200) NULL AFTER number;
