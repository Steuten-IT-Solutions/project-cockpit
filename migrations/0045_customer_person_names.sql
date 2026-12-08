-- Salutation, first and last name of a private customer and of a business customer's contact
-- person (Ansprechpartner). name and contact_name stay: they are the full name as printed
-- (address block, e-invoice BT-44/BT-56) and are written from first and last name on every
-- save. salutation: mr (Herr/Mr), ms (Frau/Ms) or NULL (none given). A company keeps one
-- name; its first_name/last_name stay NULL.
ALTER TABLE customers
    ADD COLUMN salutation VARCHAR(10) NULL AFTER name,
    ADD COLUMN first_name VARCHAR(100) NULL AFTER salutation,
    ADD COLUMN last_name VARCHAR(100) NULL AFTER first_name,
    ADD COLUMN contact_salutation VARCHAR(10) NULL AFTER contact_name,
    ADD COLUMN contact_first_name VARCHAR(100) NULL AFTER contact_salutation,
    ADD COLUMN contact_last_name VARCHAR(100) NULL AFTER contact_first_name;

-- Existing names are split at the last space ("Max von Müller" becomes "Max von" + "Müller"),
-- the same rule as splitName() in app/shared/lib/personName.ts; a single word is the last
-- name. The salutation is not guessed. The owner checks the result once on the customer pages.
UPDATE customers
    SET last_name = SUBSTRING_INDEX(TRIM(name), ' ', -1),
        first_name = NULLIF(TRIM(LEFT(TRIM(name), CHAR_LENGTH(TRIM(name)) - CHAR_LENGTH(SUBSTRING_INDEX(TRIM(name), ' ', -1)))), '')
    WHERE kind = 'private' AND TRIM(name) <> '';

UPDATE customers
    SET contact_last_name = SUBSTRING_INDEX(TRIM(contact_name), ' ', -1),
        contact_first_name = NULLIF(TRIM(LEFT(TRIM(contact_name), CHAR_LENGTH(TRIM(contact_name)) - CHAR_LENGTH(SUBSTRING_INDEX(TRIM(contact_name), ' ', -1)))), '')
    WHERE contact_name IS NOT NULL AND TRIM(contact_name) <> '';

CREATE INDEX customers_last_name ON customers (last_name);
