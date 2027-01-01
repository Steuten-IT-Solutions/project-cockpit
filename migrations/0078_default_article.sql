-- The default article (Standardartikel): its price for the customer is proposed when an order or
-- an hourly rate agreement is written without an agreed rate. At most one (the code keeps it so).
ALTER TABLE catalog_items
    ADD COLUMN is_default TINYINT(1) NOT NULL DEFAULT 0;

-- The article the owner uses for support on site starts as the default; changeable on the article's page.
UPDATE catalog_items SET is_default = 1 WHERE name = 'IT-Support' AND archived_at IS NULL ORDER BY id LIMIT 1;
