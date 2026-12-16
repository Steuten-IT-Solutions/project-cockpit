-- The owner's full name (first and last name) for a sole proprietorship that is not in the
-- commercial register: its trading name ("Steuten IT Solutions") is not a legal name, so
-- invoices must also name the person (§ 14 Abs. 4 Nr. 1 UStG: "vollständiger Name" of the
-- supplier; § 2 Abs. 1 Nr. 1 DL-InfoV: "Familien- und Vornamen"). NULL for a company that
-- trades under its registered name (e.g. a GmbH).
ALTER TABLE company_settings
    ADD COLUMN owner_name VARCHAR(100) NULL AFTER contact_name;

-- The settings page labelled contact_name "Inhaber / Ansprechpartner" until now, so it holds
-- the owner's name in a one-person business; the owner can change it on the settings page.
UPDATE company_settings SET owner_name = contact_name WHERE id = 1 AND contact_name IS NOT NULL;
