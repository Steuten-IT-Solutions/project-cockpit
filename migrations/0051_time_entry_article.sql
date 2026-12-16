-- The article a time entry was recorded for (e.g. "IT-Support"). Billing uses its name as the
-- invoice position and the typed text as the position's description. NULL for entries without
-- an article, whose first text line stays the position name.
ALTER TABLE time_entries
    ADD COLUMN catalog_item_id INT UNSIGNED NULL AFTER order_id;
